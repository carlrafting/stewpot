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

const openFeedsKey = "open-feeds";

// Reloading collapses every <details>, so remember which feeds were open.
const reloadKeepingOpenFeeds = () => {
  const open = [...document.querySelectorAll("details[data-feed-id][open]")]
    .map((el) => el.dataset.feedId);
  sessionStorage.setItem(openFeedsKey, JSON.stringify(open));
  globalThis.location.reload();
};

const restoreOpenFeeds = () => {
  const stored = sessionStorage.getItem(openFeedsKey);
  if (stored === null) return;
  sessionStorage.removeItem(openFeedsKey);
  try {
    const ids = new Set(JSON.parse(stored));
    for (const el of document.querySelectorAll("details[data-feed-id]")) {
      if (ids.has(el.dataset.feedId)) el.setAttribute("open", "");
    }
  } catch {
    // ignore malformed state
  }
};

restoreOpenFeeds();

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
    const template = document.createElement("template");
    template.innerHTML = html;
    const updated = template.content.querySelector("details[data-feed-id]");
    const current = this.closest("details");
    if (!updated || !current) throw new Error("unexpected response");
    // Keep the feed expanded or collapsed, as the user left it.
    if (current.open) updated.setAttribute("open", "");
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
    reloadKeepingOpenFeeds();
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
    reloadKeepingOpenFeeds();
  } catch (error) {
    fetchAllStatus.textContent = `Unable to fetch feeds: ${
      error instanceof Error ? error.message : String(error)
    }`;
    fetchAllButton.disabled = false;
  }
});
