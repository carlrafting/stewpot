// Applies the saved theme before the page paints, so dark mode doesn't flash.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "light" || theme === "dark" || theme === "auto") {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // Storage can be blocked; the page then follows the system theme.
}
