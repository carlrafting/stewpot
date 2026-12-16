// Applies the saved theme before the page paints, so dark mode doesn't flash.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "light" || theme === "dark" || theme === "auto") {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // Storage can be blocked; the page then follows the system theme.
}

// Panel layout chosen on wide screens: hidden sidebar or reading pane, and
// the reading pane's width.
try {
  const root = document.documentElement;
  if (localStorage.getItem("noside") === "1") root.classList.add("noside");
  if (localStorage.getItem("noreader") === "1") {
    root.classList.add("noreader");
  }
  const width = Number(localStorage.getItem("reader-width"));
  if (width > 0) root.style.setProperty("--reader-width", `${width}px`);
} catch {
  // ignore
}
