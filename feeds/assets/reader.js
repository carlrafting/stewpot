// Progressive enhancement for the reader. Pages are rendered on the server, so
// reading and moving around (river, sources, opening items, settings) works
// without this file; it makes those quicker. Actions that change data
// (subscribe, fetch, import) and the theme, pane and copy controls need it.

function querySelectorAll(selector, root = document) {
  const elements = [...root.querySelectorAll(selector)];
  return Object.assign(elements, {
    first() {
      return elements.at(0);
    },
    last() {
      return elements.at(-1);
    },
  });
}

const $ = (selector, root = document) =>
  querySelectorAll(selector, root).first();
const $$ = (selector, root = document) => querySelectorAll(selector, root);

const errorMessage = (error) =>
  error instanceof Error ? error.message : String(error);

const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
void fetch("/timezone/browser", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ timeZone: browserTimeZone }),
}).then(async (response) => {
  if (!response.ok) {
    throw new Error("Unable to synchronize the browser timezone");
  }
  if ((await response.json()).reload) location.reload();
}).catch((error) => console.error(error));

const locale = document.documentElement.lang.split("-")[0];
const messagesResponse = await fetch(`/locales/${locale}.json`);
if (!messagesResponse.ok) {
  throw new Error(`Unable to load ${locale} translations`);
}
const messages = await messagesResponse.json();
const t = (key, values = {}) =>
  (messages[key] || key).replace(
    /\{(\w+)\}/g,
    (_, name) => `${values[name] ?? ""}`,
  );

// Status messages. A message can be carried over a reload with `flash`.
const toast = $("#toast");
let toastTimer;
const say = (text, { sticky = false } = {}) => {
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = text;
  if (!sticky && text) {
    toastTimer = setTimeout(() => (toast.textContent = ""), 6000);
  }
};
const flashKey = "stewpot-flash";
const reloadWith = (message, url = location.href) => {
  try {
    sessionStorage.setItem(flashKey, message);
  } catch {
    // ignore: the message is a nicety
  }
  location.assign(url);
};
try {
  const flash = sessionStorage.getItem(flashKey);
  if (flash) {
    sessionStorage.removeItem(flashKey);
    say(flash);
  }
} catch {
  // ignore
}

// Theme picker on the settings page.
const root = document.documentElement;
for (const input of $$('[data-theme-picker] input[name="theme"]')) {
  input.checked = input.value === (root.dataset.theme || "auto");
  input.addEventListener("change", () => {
    root.dataset.theme = input.value;
    try {
      localStorage.setItem("theme", input.value);
    } catch {
      say(t("unable_save_theme"));
    }
  });
}

// Subscribe
const postSubscribe = async (body) => {
  const response = await fetch("/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
};

const confirmFeed = (url) =>
  new Promise((resolve) => {
    const dialog = $("#confirm-feed");
    $("#confirm-feed-message", dialog).textContent = t("confirm_discovered", {
      url,
    });
    dialog.returnValue = "";
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
    dialog.showModal();
  });

for (const form of $$("form[data-subscribe]")) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = form.elements.namedItem("url");
    const button = $("button", form);
    const dialog = form.closest("dialog");
    const status = dialog && $(".subscribe-status", dialog);
    const report = (message, options) => {
      if (dialog?.open && status) status.textContent = message;
      else say(message, options);
    };
    const url = input.value.trim();
    if (!url) return;
    button.disabled = true;
    report(t("subscribing"), { sticky: true });
    try {
      let result = await postSubscribe({ url });
      if (result.confirmationRequired) {
        if (!await confirmFeed(result.url)) {
          report("");
          return;
        }
        result = await postSubscribe({ url, confirmedUrl: result.url });
      }
      const host = new URL(result.feed.url).hostname;
      reloadWith(
        t("subscribed", { host }),
        `/?source=${encodeURIComponent(result.feed.id)}`,
      );
    } catch (error) {
      report(t("unable_subscribe", { error: errorMessage(error) }));
      input.focus();
    } finally {
      button.disabled = false;
    }
  });
}

// Sidebar subscribe dialog
const subscribeDialog = $("#subscribe-dialog");
const subscribeTrigger = $('[data-action="subscribe"]');

if (subscribeDialog && subscribeTrigger) {
  subscribeTrigger.addEventListener("click", () => {
    $(".subscribe-status", subscribeDialog).textContent = "";
    subscribeDialog.showModal();
    $("input", subscribeDialog)?.focus();
  });

  subscribeDialog.addEventListener("click", (event) => {
    if (event.target !== subscribeDialog) return;
    const bounds = subscribeDialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    ) {
      subscribeDialog.close();
    }
  });
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-unsubscribe]");
  if (!button || button.disabled) return;
  const host = button.dataset.host;
  if (!confirm(t("confirm_unsubscribe", { host }))) return;

  button.disabled = true;
  say(t("unsubscribing", { host }), { sticky: true });
  try {
    const response = await fetch("/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: button.dataset.unsubscribe }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || response.statusText);
    reloadWith(t("unsubscribed", { host }), "/sources");
  } catch (error) {
    say(t("unable_unsubscribe", { error: errorMessage(error) }));
    button.disabled = false;
  }
});

// OPML import, from a file picker or a drop zone.
const importInput = $('[name="import-file"]');

const describeImport = ({ added, skipped }) => {
  if (added === 0 && skipped.length === 0) return t("no_feeds_found");
  if (added === 0) return t("no_new_feeds_skipped", { count: skipped.length });
  const category = locale === "uk"
    ? new Intl.PluralRules(locale).select(added)
    : added === 1
    ? "one"
    : "other";
  const feeds = locale === "uk" && category === "few"
    ? "стрічки"
    : t(category === "one" ? "feed" : "feeds");
  return skipped.length > 0
    ? t("imported_with_skipped", {
      count: added,
      feeds,
      skipped: skipped.length,
    })
    : t("imported", { count: added, feeds });
};

const importFile = async (file) => {
  say(t("importing"), { sticky: true });
  try {
    const response = await fetch("/import", {
      method: "POST",
      headers: { "content-type": "application/xml" },
      body: await file.text(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || response.statusText);
    if (data.added > 0) reloadWith(describeImport(data), "/sources");
    else say(describeImport(data));
  } catch (error) {
    say(t("unable_import", { error: errorMessage(error) }));
  }
};

document.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="import"]')) importInput?.click();
});

importInput?.addEventListener("change", () => {
  const file = importInput.files?.[0];
  importInput.value = "";
  if (file) importFile(file);
});

for (const zone of $$("[data-drop]")) {
  zone.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    zone.classList.add("dragging");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragging"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("dragging");
    const file = event.dataTransfer?.files?.[0];
    if (file) importFile(file);
  });
}

// Fetching. Fetch all goes feed by feed so it can show progress.
const progress = $(".progress");
const showProgress = (done, total, name) => {
  if (!progress) return;
  progress.hidden = false;
  $(".label", progress).textContent = `${
    t("fetching").toLowerCase()
  } ${done} / ${total}`;
  $(".now", progress).textContent = name;
  $(".track i", progress).style.setProperty(
    "--done",
    `${(done / total) * 100}%`,
  );
};

const parseHTML = (html) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

const fetchOne = async (id) => {
  const card = $$("[data-feed-id]").find((el) => el.dataset.feedId === id);
  card?.classList.add("busy");
  const response = await fetch(`/fetch/${encodeURIComponent(id)}`, {
    method: "POST",
  });
  if (response.ok) {
    const updated = parseHTML(await response.text()).firstElementChild;
    if (card && updated) card.replaceWith(updated);
    return true;
  }
  card?.classList.remove("busy");
  return false;
};

const sources = () =>
  $$(".sidebar a[data-source]").map((link) => ({
    id: link.dataset.source,
    name: $(".name", link)?.textContent ?? "",
  }));

for (const button of $$('[name="fetch-all"]')) {
  button.addEventListener("click", async () => {
    const list = sources();
    if (list.length === 0) return;
    for (const other of $$('[name="fetch-all"], [data-fetch]')) {
      other.disabled = true;
    }
    let failed = 0;
    for (const [index, source] of list.entries()) {
      showProgress(index, list.length, source.name);
      try {
        if (!(await fetchOne(source.id))) failed++;
      } catch {
        failed++;
      }
    }
    showProgress(list.length, list.length, "");
    reloadWith(
      t("fetch_all_done", {
        fetched: list.length - failed,
        total: list.length,
        failed,
      }),
    );
  });
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-fetch]");
  if (!button || button.disabled) return;
  button.disabled = true;
  const label = button.textContent;
  button.textContent = t("fetching");
  try {
    const ok = await fetchOne(button.dataset.fetch);
    reloadWith(ok ? t("fetched") : t("unable_fetch_feed"));
  } catch (error) {
    say(t("unable_fetch_feed", { error: errorMessage(error) }));
    button.textContent = label;
    button.disabled = false;
  }
});

// Copy buttons
for (const button of $$("[data-copy]")) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      say(t("copied"));
    } catch {
      say(t("unable_copy"));
    }
  });
}

// River: open items in the reading pane without reloading the page, on
// screens wide enough to show the river and the pane side by side.
const pane = $("#pane .pane-body");
// Keep in step with the wide-screen media queries in styles.css.
const wide = matchMedia("(width > 73.75rem)");
let paneRequestId = 0;
let paneController;

const selectItem = (key) => {
  for (const item of $$(".item")) {
    const on = item.dataset.key === key;
    item.classList.toggle("on", on);
    const link = $("h3 a", item);
    if (on) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
};

const openItem = async (href, { push = true } = {}) => {
  const url = new URL(href, location.href);
  const requestId = ++paneRequestId;
  paneController?.abort();
  paneController = new AbortController();
  try {
    const response = await fetch(`/pane${url.search}`, {
      signal: paneController.signal,
    });
    if (!response.ok) throw new Error(response.statusText);
    const html = await response.text();
    if (requestId !== paneRequestId) return;
    pane.innerHTML = html;
    selectItem(url.searchParams.get("item"));
    if (push) history.pushState(null, "", url);
    document.body.classList.toggle("has-open", url.searchParams.has("item"));
    // Opening an item brings a hidden reading pane back.
    if (url.searchParams.has("item")) showReader();
  } catch (error) {
    if (requestId !== paneRequestId || error?.name === "AbortError") return;
    location.assign(url);
  }
};

if (pane) {
  document.addEventListener("click", (event) => {
    const link = event.target.closest(".item h3 a, .pane .pager a");
    if (!link || !wide.matches) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) {
      return;
    }
    event.preventDefault();
    openItem(link.href);
  });

  addEventListener("popstate", () => {
    if (wide.matches) openItem(location.href, { push: false });
    else location.reload();
  });

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey) return;
    if (event.altKey || event.target.closest("input, textarea, select")) {
      return;
    }
    const items = $$(".item");
    if (event.key === "j" || event.key === "k") {
      if (items.length === 0) return;
      const current = items.findIndex((item) => item.classList.contains("on"));
      const next = event.key === "j"
        ? Math.min(current + 1, items.length - 1)
        : Math.max(current - 1, 0);
      const link = $("h3 a", items[current === -1 ? 0 : next]);
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: "nearest" });
      if (wide.matches) openItem(link.href);
      else location.assign(link.href);
    } else if (event.key === "o") {
      const original = $(".pane .r a");
      if (original) open(original.href, "_blank", "noopener,noreferrer");
    }
  });
}

// Settings: mark the section in view in the menu on the right.
const toc = $(".toc");
if (toc && "IntersectionObserver" in globalThis) {
  const links = $$("a", toc);
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const link of links) {
        link.classList.toggle(
          "on",
          link.getAttribute("href") === `#${entry.target.id}`,
        );
      }
    }
  }, { root: $("main"), rootMargin: "0px 0px -70% 0px" });
  for (const section of $$(".sections section")) observer.observe(section);
}

// Wide screens: hide the sidebar ([) or the reading pane (\\), and resize
// the pane by dragging its left edge. Choices are kept in this browser.
const html = document.documentElement;
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
};
function showReader() {
  if (!html.classList.contains("noreader")) return;
  html.classList.remove("noreader");
  remember("noreader", "0");
}

const toggle = (name) => {
  const hidden = html.classList.toggle(name === "side" ? "noside" : "noreader");
  remember(name === "side" ? "noside" : "noreader", hidden ? "1" : "0");
};

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-toggle]");
  if (button) toggle(button.dataset.toggle);
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey) return;
  if (event.altKey || event.target.closest("input, textarea, select")) return;
  if (!wide.matches) return;
  if (event.key === "[") {
    event.preventDefault();
    toggle("side");
  } else if (event.key === "\\" && $("#pane")) {
    event.preventDefault();
    toggle("reader");
  }
});

const grip = $("#pane .grip");
if (grip) {
  const paneElement = $("#pane");
  // Sizes follow the browser's font size, like the stylesheet's rem values.
  const rem = (n) => n * parseFloat(getComputedStyle(html).fontSize);
  const sidebar = $(".sidebar");
  const minWidth = rem(22.5);
  // The pane can grow until the river is down to its own minimum width.
  const maxWidth = () =>
    Math.max(
      minWidth,
      innerWidth - (sidebar?.getBoundingClientRect().width ?? 0) - rem(22.5),
    );
  // Tells assistive tech the pane's width and the range it can take.
  const describeWidth = () => {
    grip.setAttribute("aria-valuemin", String(Math.round(minWidth)));
    grip.setAttribute("aria-valuemax", String(Math.round(maxWidth())));
    const width = Math.round(paneElement.getBoundingClientRect().width);
    // A hidden pane has no width to report.
    if (width >= minWidth) grip.setAttribute("aria-valuenow", String(width));
  };
  const setWidth = (px) => {
    const width = Math.round(Math.max(minWidth, Math.min(px, maxWidth())));
    html.style.setProperty("--reader-width", `${width}px`);
    grip.setAttribute("aria-valuemax", String(Math.round(maxWidth())));
    grip.setAttribute("aria-valuenow", String(width));
    remember("reader-width", String(width));
  };
  describeWidth();
  addEventListener("resize", describeWidth);
  grip.addEventListener("pointerdown", (event) => {
    grip.setPointerCapture(event.pointerId);
    grip.classList.add("on");
    html.classList.add("resizing");
    const move = (moveEvent) =>
      setWidth(
        html.dir === "rtl" ? moveEvent.clientX : innerWidth - moveEvent.clientX,
      );
    // A drag can also end by being cancelled (touch, a system gesture) or by
    // losing the pointer capture; any of these ends the resize.
    const end = () => {
      grip.classList.remove("on");
      html.classList.remove("resizing");
      grip.removeEventListener("pointermove", move);
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        grip.removeEventListener(type, end);
      }
    };
    grip.addEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      grip.addEventListener(type, end);
    }
  });
  grip.addEventListener("keydown", (event) => {
    const current = paneElement.getBoundingClientRect().width;
    const direction = html.dir === "rtl" ? -1 : 1;
    if (event.key === "ArrowLeft") setWidth(current + 40 * direction);
    else if (event.key === "ArrowRight") setWidth(current - 40 * direction);
    else return;
    event.preventDefault();
  });
  grip.addEventListener("dblclick", () => {
    html.style.removeProperty("--reader-width");
    remember("reader-width", "");
    describeWidth();
  });
}

// Settings: check for and install upgrades.
const upgradeRow = $("[data-upgrade]");
if (upgradeRow) {
  const note = $(".upgrade-note", upgradeRow);
  const checkButton = $("[data-upgrade-check]", upgradeRow);
  const installButton = $("[data-upgrade-install]", upgradeRow);
  const banner = $("[data-restart-banner]");
  const current = upgradeRow.dataset.current;

  const render = (status) => {
    installButton.hidden = !status.available || Boolean(status.installed);
    installButton.textContent = `↑ upgrade to ${status.latest}`;
    installButton.disabled = status.busy;
    if (status.installed) {
      if (banner) {
        $("[data-installed]", banner).textContent = status.installed;
        banner.hidden = false;
      }
      note.textContent =
        `Installed ${status.installed}. Restart the reader to switch.`;
    } else if (status.error) {
      note.textContent = status.error;
    } else if (status.available) {
      note.textContent =
        `${status.latest} is available. The reader installs it, then you restart it to switch.`;
    } else if (status.latest) {
      note.textContent = `You're on the latest version, ${current}.`;
    }
  };

  const check = async (force) => {
    checkButton.disabled = true;
    try {
      const response = await fetch(`/upgrade${force ? "?check=1" : ""}`);
      render(await response.json());
    } catch (error) {
      note.textContent = `Couldn't check for updates: ${errorMessage(error)}`;
    } finally {
      checkButton.disabled = false;
    }
  };

  checkButton.addEventListener("click", () => check(true));
  installButton.addEventListener("click", async () => {
    installButton.disabled = true;
    checkButton.disabled = true;
    note.textContent = "Upgrading… this takes a few seconds.";
    try {
      const response = await fetch("/upgrade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const status = await response.json();
      render(status);
    } catch (error) {
      note.textContent = `Couldn't upgrade: ${errorMessage(error)}`;
      installButton.disabled = false;
    } finally {
      checkButton.disabled = false;
    }
  });

  if (
    !upgradeRow.querySelector(".upgrade-note").textContent.startsWith(
      "Installed",
    )
  ) {
    check(false);
  }
}
