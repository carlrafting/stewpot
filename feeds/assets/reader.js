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
    button.textContent = this.value;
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
    if (!updated || !current) throw new Error("unexpected response");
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
    button.textContent = "Fetching…";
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
      button.title = `Unable to fetch feed: ${
        error instanceof Error ? error.message : String(error)
      }`;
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

const subscribeButton = document.querySelector('[name="subscribe"]');
const subscribeStatus = document.querySelector("#subscribe-status");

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
  const input = prompt("Feed URL to subscribe to:");
  if (!input || !input.trim()) return;

  subscribeButton.disabled = true;
  subscribeStatus.textContent = "Subscribing...";

  try {
    let result = await postSubscribe({ url: input.trim() });
    if (result.confirmationRequired) {
      if (!confirm(`Subscribe to discovered feed at "${result.url}"?`)) {
        subscribeStatus.textContent = "";
        return;
      }
      result = await postSubscribe({
        url: input.trim(),
        confirmedUrl: result.url,
      });
    }
    feedList.append(parseHTML(result.html));
    subscribeStatus.textContent = "";
  } catch (error) {
    subscribeStatus.textContent = `Unable to subscribe: ${
      error instanceof Error ? error.message : String(error)
    }`;
  } finally {
    subscribeButton.disabled = false;
  }
});

const fetchAllButton = document.querySelector('[name="fetch-all"]');
const fetchAllStatus = document.querySelector("#fetch-all-status");

fetchAllButton?.addEventListener("click", async () => {
  if (!(fetchAllButton instanceof HTMLButtonElement)) return;

  fetchAllButton.disabled = true;
  fetchAllStatus.textContent = "Fetching feeds…";

  try {
    const response = await fetch("/fetch-all", { method: "POST" });
    if (!response.ok) {
      throw new Error(await response.text() || response.statusText);
    }
    replaceFeedList(await response.text());
    fetchAllStatus.textContent = "";
  } catch (error) {
    fetchAllStatus.textContent = `Unable to fetch feeds: ${
      error instanceof Error ? error.message : String(error)
    }`;
  } finally {
    fetchAllButton.disabled = false;
  }
});

const importButton = document.querySelector('[name="import"]');
const importInput = document.querySelector('[name="import-file"]');
const importStatus = document.querySelector("#import-status");

const describeImport = ({ added, skipped }) => {
  if (added === 0 && skipped.length === 0) return "No feeds found in file";
  if (added === 0) return `No new feeds, skipped ${skipped.length}`;
  const feeds = added === 1 ? "feed" : "feeds";
  return skipped.length > 0
    ? `Imported ${added} ${feeds}, skipped ${skipped.length}`
    : `Imported ${added} ${feeds}`;
};

importButton?.addEventListener("click", () => importInput?.click());

importInput?.addEventListener("change", async () => {
  const file = importInput.files?.[0];
  if (!file) return;

  importButton.disabled = true;
  importStatus.textContent = "Importing…";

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
    importStatus.textContent = describeImport(data);
  } catch (error) {
    importStatus.textContent = `Unable to import: ${
      error instanceof Error ? error.message : String(error)
    }`;
  } finally {
    importButton.disabled = false;
    // Allow picking the same file again.
    importInput.value = "";
  }
});
