const mixin = (Base) => {
  return class extends Base {
    constructor() {
      super();
      console.log("created instance of", this);
    }
    connectedCallback() {
      console.log("connected", this);
    }
    disconnectedCallback() {
      console.log("disconnected", this);
    }
    adoptedCallback() {
      console.log("adopted", this);
    }
    attributeChangedCallback(name, oldValue, newValue) {
      console.log("attribute", name, "changed from", oldValue, "to", newValue);
    }
  };
};

const parseHTML = (html) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

const findFeed = (root, id) =>
  [...root.querySelectorAll("details[data-feed-id]")]
    .find((el) => el.dataset.feedId === id);

const locale = document.documentElement.lang;
const messagesResponse = await fetch(`/locales/${locale}.json`);
if (!messagesResponse.ok) {
  throw new Error(`Unable to load ${locale} translations`);
}
const messages = await messagesResponse.json();
const t = (key, values = {}) =>
  (messages[key] || key).replace(
    /\{(\w+)\}/g,
    (_, name) => String(values[name] ?? ""),
  );

// Keep a feed expanded or collapsed, as the user left it.
const keepOpenState = (current, updated) => {
  if (current.open) updated.setAttribute("open", "");
};

class ToggleDetails extends mixin(HTMLElement) {
  connectedCallback() {
    const template = document.querySelector("#toggle-details-template");
    this.append(document.importNode(template?.content, true));
    this.addEventListener("click", this.clickHandler);
  }
  clickHandler(event) {
    const details = document.querySelectorAll("details");
    const target = event.target;

    if (target && target.name === "toggle-state") {
      const value = target.value;

      if (!value) return;

      if (value === "collapse") {
        [...details].forEach((el) => {
          if (el.open) {
            el.removeAttribute("open");
          }
        });
      }
      if (value === "expand") {
        [...details].forEach((el) => {
          if (!el.open) {
            el.setAttribute("open", "");
          }
        });
      }
    }
  }
}

class ToggleTheme extends mixin(HTMLElement) {
  static #rootElement = document.querySelector(":root");
  static #templateElement = document.querySelector("#toggle-theme-template");
  static #storeKey = "theme";
  static #themes = ["auto", "light", "dark"];

  connectedCallback() {
    this.append(
      document.importNode(ToggleTheme.#templateElement.content, true),
    );
    this.addEventListener("submit", this.submitHandler);
    this.updateButton();
  }

  get value() {
    return localStorage.getItem(ToggleTheme.#storeKey) ||
      ToggleTheme.#rootElement.dataset.theme;
  }

  set value(theme) {
    ToggleTheme.#rootElement.dataset.theme = theme;
    localStorage.setItem(ToggleTheme.#storeKey, theme);
  }

  toggleTheme() {
    const themes = ToggleTheme.#themes;
    const nextIndex = (themes.indexOf(this.value) + 1) % themes.length;
    this.value = themes[nextIndex];
  }

  updateButton() {
    const button = this.querySelector("button");
    button.textContent = t(this.value);
  }

  submitHandler(event) {
    event.preventDefault();
    this.toggleTheme();
    this.updateButton();
  }
}

class FetchItems extends mixin(HTMLElement) {
  static tagName = "fetch-items";
  static #templateElement = document.querySelector("#fetch-items-template");
  static observedAttributes = ["for"];
  connectedCallback() {
    this.append(document.importNode(FetchItems.#templateElement.content, true));
    this.addEventListener("click", (event) => this.clickHandler(event));
  }
  replaceWithUpdatedFeed(html) {
    const updated = parseHTML(html).querySelector("details[data-feed-id]");
    const current = this.closest("details");
    if (!updated || !current) throw new Error(t("unexpected_response"));
    keepOpenState(current, updated);
    current.replaceWith(updated);
  }
  async clickHandler(event) {
    const button = this.querySelector("button");
    if (!button || !button.contains(event.target)) return;

    // This element lives inside <summary>; don't toggle the <details>.
    event.preventDefault();
    event.stopPropagation();

    const id = this.getAttribute("for");
    if (!id || button.disabled) return;

    const label = button.textContent;
    button.disabled = true;
    button.textContent = t("fetching");
    button.removeAttribute("title");

    try {
      const response = await fetch(`/fetch/${encodeURIComponent(id)}`, {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(await response.text() || response.statusText);
      }
      this.replaceWithUpdatedFeed(await response.text());
    } catch (error) {
      button.textContent = label;
      button.title = t("unable_fetch_feed", {
        error: error instanceof Error ? error.message : String(error),
      });
      button.disabled = false;
    }
  }
}

customElements.define("toggle-theme", ToggleTheme);
customElements.define("toggle-details", ToggleDetails);
customElements.define("fetch-items", FetchItems);

const feedList = document.querySelector("main");

const replaceFeedList = (html) => {
  const updated = parseHTML(html);
  for (const current of feedList.querySelectorAll("details[data-feed-id]")) {
    const match = findFeed(updated, current.dataset.feedId);
    if (match) keepOpenState(current, match);
  }
  feedList.replaceChildren(updated);
};

// One shared status region for every header toolbar action. Actions can
// overlap (e.g. Subscribe while Fetch All runs), so each action gets a token.
// Any message (progress, result or error) replaces what is shown and takes
// ownership; clearing only happens while the action still owns the status, so
// a quiet success never wipes another action's message.
const toolbarStatus = document.querySelector("#toolbar-status");
let statusOwner = null;

const setStatus = (owner, text) => {
  if (!text && statusOwner !== owner) return;
  statusOwner = text ? owner : null;
  if (toolbarStatus) toolbarStatus.textContent = text;
};

const claimStatus = (text) => {
  const owner = Symbol();
  setStatus(owner, text);
  return owner;
};

const errorMessage = (error) =>
  error instanceof Error ? error.message : String(error);

const subscribeButton = document.querySelector('[name="subscribe"]');

const postSubscribe = async (body) => {
  const response = await fetch("/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || response.statusText);
  }
  return data;
};

subscribeButton?.addEventListener("click", async () => {
  const input = prompt(t("prompt_feed_url"));
  if (!input || !input.trim()) return;

  subscribeButton.disabled = true;
  const status = claimStatus(t("subscribing"));

  try {
    let result = await postSubscribe({ url: input.trim() });
    if (result.confirmationRequired) {
      if (!confirm(t("confirm_discovered", { url: result.url }))) {
        setStatus(status, "");
        return;
      }
      result = await postSubscribe({
        url: input.trim(),
        confirmedUrl: result.url,
      });
    }
    feedList.append(parseHTML(result.html));
    setStatus(status, "");
  } catch (error) {
    setStatus(status, t("unable_subscribe", { error: errorMessage(error) }));
  } finally {
    subscribeButton.disabled = false;
  }
});

const fetchAllButton = document.querySelector('[name="fetch-all"]');

fetchAllButton?.addEventListener("click", async () => {
  if (!(fetchAllButton instanceof HTMLButtonElement)) return;

  fetchAllButton.disabled = true;
  const status = claimStatus(t("fetching_feeds"));

  try {
    const response = await fetch("/fetch-all", { method: "POST" });
    if (!response.ok) {
      throw new Error(await response.text() || response.statusText);
    }
    replaceFeedList(await response.text());
    setStatus(status, "");
  } catch (error) {
    setStatus(status, t("unable_fetch_feeds", { error: errorMessage(error) }));
  } finally {
    fetchAllButton.disabled = false;
  }
});

const importButton = document.querySelector('[name="import"]');
const importInput = document.querySelector('[name="import-file"]');

const describeImport = ({ added, skipped }) => {
  if (added === 0 && skipped.length === 0) return t("no_feeds_found");
  if (added === 0) {
    return t("no_new_feeds_skipped", { count: skipped.length });
  }
  const feeds = t(added === 1 ? "feed" : "feeds");
  return skipped.length > 0
    ? t("imported_with_skipped", {
      count: added,
      feeds,
      skipped: skipped.length,
    })
    : t("imported", { count: added, feeds });
};

importButton?.addEventListener("click", () => importInput?.click());

importInput?.addEventListener("change", async () => {
  const file = importInput.files?.[0];
  if (!file) return;

  importButton.disabled = true;
  const status = claimStatus(t("importing"));

  try {
    const response = await fetch("/import", {
      method: "POST",
      headers: { "content-type": "application/xml" },
      body: await file.text(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || response.statusText);
    }
    if (data.html) feedList.append(parseHTML(data.html));
    setStatus(status, describeImport(data));
  } catch (error) {
    setStatus(status, t("unable_import", { error: errorMessage(error) }));
  } finally {
    importButton.disabled = false;
    // Allow picking the same file again.
    importInput.value = "";
  }
});
