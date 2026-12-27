import css from "./assets/styles.css" with { type: "text" };
import articleCss from "./assets/article.css" with { type: "text" };
import js from "./assets/reader.js" with { type: "text" };
import themeJs from "./assets/theme.js" with { type: "text" };
import icon from "./assets/rss-icon.svg" with { type: "text" };
import mark from "./assets/stewpot-mark.svg" with { type: "text" };
import reader from "./templates/reader.html.vto" with { type: "text" };
import article from "./templates/article.html.vto" with { type: "text" };
import layout from "./templates/layout.html.vto" with { type: "text" };
import settings from "./templates/settings.html.vto" with { type: "text" };
import sources from "./templates/sources.html.vto" with { type: "text" };
import addForm from "./templates/partials/add-form.html.vto" with {
  type: "text",
};
import firstRun from "./templates/partials/first-run.html.vto" with {
  type: "text",
};
import item from "./templates/partials/item.html.vto" with { type: "text" };
import logo from "./templates/partials/logo.html.vto" with { type: "text" };
import pane from "./templates/partials/pane.html.vto" with { type: "text" };
import sidebar from "./templates/partials/sidebar.html.vto" with {
  type: "text",
};
import sourceCard from "./templates/partials/source-card.html.vto" with {
  type: "text",
};
import sourceCards from "./templates/partials/source-cards.html.vto" with {
  type: "text",
};
import tabbar from "./templates/partials/tabbar.html.vto" with { type: "text" };

export { articleCss, css, icon, js, mark, themeJs };
export const templates = {
  "/reader.html.vto": reader,
  "/article.html.vto": article,
  "/layout.html.vto": layout,
  "/settings.html.vto": settings,
  "/sources.html.vto": sources,
  "/partials/add-form.html.vto": addForm,
  "/partials/first-run.html.vto": firstRun,
  "/partials/item.html.vto": item,
  "/partials/logo.html.vto": logo,
  "/partials/pane.html.vto": pane,
  "/partials/sidebar.html.vto": sidebar,
  "/partials/source-card.html.vto": sourceCard,
  "/partials/source-cards.html.vto": sourceCards,
  "/partials/tabbar.html.vto": tabbar,
};
