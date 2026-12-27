import en from "./assets/locales/en.json" with { type: "json" };
import sv from "./assets/locales/sv.json" with { type: "json" };
import de from "./assets/locales/de.json" with { type: "json" };
import fr from "./assets/locales/fr.json" with { type: "json" };
import es from "./assets/locales/es.json" with { type: "json" };
import zh from "./assets/locales/zh.json" with { type: "json" };
import ru from "./assets/locales/ru.json" with { type: "json" };
import uk from "./assets/locales/uk.json" with { type: "json" };
import fi from "./assets/locales/fi.json" with { type: "json" };
import ja from "./assets/locales/ja.json" with { type: "json" };
import ar from "./assets/locales/ar.json" with { type: "json" };
import fa from "./assets/locales/fa.json" with { type: "json" };
import hi from "./assets/locales/hi.json" with { type: "json" };
import nl from "./assets/locales/nl.json" with { type: "json" };
import pt from "./assets/locales/pt.json" with { type: "json" };

/** Languages supported by the reader. */
export type ReaderLocale =
  | "en"
  | "sv"
  | "de"
  | "fr"
  | "es"
  | "zh"
  | "ru"
  | "uk"
  | "fi"
  | "ja"
  | "ar"
  | "fa"
  | "hi"
  | "nl"
  | "pt";

export type ReaderTranslations = {
  feed_sources: string;
  feed_items: string;
  subscribe: string;
  cancel: string;
  fetch_all: string;
  import: string;
  export: string;
  language: string;
  timezone: string;
  timezone_description: string;
  save_timezone: string;
  use_browser_timezone: string;
  from: string;
  source: string;
  paste_feed_url: string;
  save_language: string;
  item: string;
  items: string;
  fetch: string;
  fetching: string;
  unexpected_response: string;
  expand_all: string;
  collapse_all: string;
  theme: string;
  auto: string;
  light: string;
  dark: string;
  jsr_package: string;
  github_repository: string;
  prompt_feed_url: string;
  subscribing: string;
  confirm_discovered: string;
  unable_subscribe: string;
  fetch_all_done: string;
  unable_fetch_feed: string;
  importing: string;
  unable_import: string;
  no_feeds_found: string;
  no_new_feeds_skipped: string;
  imported: string;
  imported_with_skipped: string;
  feed: string;
  feeds: string;
  skipped: string;
  everything: string;
  sources: string;
  read: string;
  manage: string;
  settings: string;
  no_sources_yet: string;
  failed: string;
  no_feeds_yet: string;
  not_fetched_yet: string;
  fetched: string;
  hide_sidebar: string;
  show_sidebar: string;
  show_reader: string;
  skip_to_content: string;
  retry: string;
  import_opml: string;
  export_opml: string;
  add_feed: string;
  feed_or_site_address: string;
  drop_opml: string;
  nothing_to_read: string;
  no_posts: string;
  save_language_description: string;
  subscribed: string;
  unsubscribe: string;
  confirm_unsubscribe: string;
  unsubscribing: string;
  unsubscribed: string;
  unable_unsubscribe: string;
  unable_save_theme: string;
  unable_copy: string;
  copied: string;
  first_run_nothing: string;
  first_run_title: string;
  first_run_lede: string;
  first_run_hint: string;
  first_run_or: string;
  first_run_drop: string;
  first_run_exported: string;
  first_run_terminal: string;
  first_run_terminal_lede: string;
  appearance: string;
  theme_description: string;
  server: string;
  server_description: string;
  address: string;
  address_loopback: string;
  address_network: string;
  password: string;
  password_description: string;
  storage: string;
  storage_description: string;
  data_folder: string;
  data_folder_description: string;
  about: string;
  development_build: string;
  development_description: string;
  upgrading: string;
  upgrading_pull: string;
  upgrading_unavailable: string;
  upgrading_terminal: string;
  copy: string;
  sections: string;
  choose_file: string;
  saved_automatically: string;
  back_to_list: string;
  hide_reader: string;
  open_original: string;
  previous_item: string;
  previous: string;
  next_item: string;
  next: string;
  your_sources: string;
  feed_link: string;
  fetch_failed_title: string;
  fetch_failed_lede: string;
  last_good_fetch: string;
  source_empty_title: string;
  source_empty_never: string;
  source_empty_valid: string;
  nothing_to_read_lede: string;
  showing_newest: string;
  undated: string;
  minutes_read: string;
  nothing_open: string;
  pick_item_to_read: string;
  move_items: string;
  hide: string;
  latest: string;
  no_change: string;
  no_items: string;
  posts_per_week: string;
  older_items_readable: string;
  reading_pane: string;
  show_reading_pane: string;
};

const translations: Record<ReaderLocale, ReaderTranslations> = {
  en,
  sv,
  de,
  fr,
  es,
  zh,
  ru,
  uk,
  fi,
  ja,
  ar,
  fa,
  hi,
  nl,
  pt,
};

export function isReaderLocale(locale: unknown): locale is ReaderLocale {
  return typeof locale === "string" && Object.hasOwn(translations, locale);
}

export function getTranslations(locale: ReaderLocale): ReaderTranslations {
  return translations[locale];
}

/** Label following a count; Ukrainian distinguishes one, few, and many. */
export function countLabel(
  locale: ReaderLocale,
  kind: "feed" | "item" | "source",
  count: number,
): string {
  const messages = getTranslations(locale);
  if (locale === "uk") {
    const category = new Intl.PluralRules(locale).select(count);
    if (kind === "source") return category === "one" ? "джерела" : "джерел";
    if (category === "few") return kind === "feed" ? "стрічки" : "записи";
    if (category === "one") return messages[kind];
    return kind === "feed" ? messages.feeds : messages.items;
  }
  const plural = kind === "feed"
    ? messages.feeds
    : kind === "item"
    ? messages.items
    : messages.sources;
  return count === 1 ? messages[kind] : plural;
}

export function resolveReaderLocale(request: Request): ReaderLocale {
  const cookieLocale = request.headers.get("cookie")
    ?.split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("feeds-locale="))
    ?.slice("feeds-locale=".length);
  if (isReaderLocale(cookieLocale)) return cookieLocale;

  const preferred = (request.headers.get("accept-language") ?? "")
    .split(",")
    .map((entry, index) => {
      const [tag, ...parameters] = entry.trim().split(";");
      const quality = parameters.find((parameter) =>
        parameter.trim().startsWith("q=")
      );
      const parsedQuality = quality ? Number(quality.trim().slice(2)) : 1;
      return {
        language: tag.toLowerCase().split("-")[0],
        quality: Number.isFinite(parsedQuality) ? parsedQuality : 0,
        index,
      };
    })
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  const firstSupported = preferred.find((entry) =>
    isReaderLocale(entry.language)
  );
  return firstSupported && isReaderLocale(firstSupported.language)
    ? firstSupported.language
    : "en";
}

export function localeCookie(locale: ReaderLocale, secure: boolean): string {
  return `feeds-locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}

export function clearLocaleCookie(secure: boolean): string {
  return `feeds-locale=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}
