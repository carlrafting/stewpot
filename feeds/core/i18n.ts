import en from "../assets/locales/en.json" with { type: "json" };
import sv from "../assets/locales/sv.json" with { type: "json" };

export type ReaderLocale = "en" | "sv";

export type ReaderTranslations = {
  feed_sources: string;
  feed_items: string;
  subscribe: string;
  fetch_all: string;
  import: string;
  export: string;
  language: string;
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
  fetching_feeds: string;
  unable_fetch_feeds: string;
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
};

const translations: Record<ReaderLocale, ReaderTranslations> = { en, sv };

export function getTranslations(locale: ReaderLocale): ReaderTranslations {
  return translations[locale];
}

export function resolveReaderLocale(request: Request): ReaderLocale {
  const cookieLocale = request.headers.get("cookie")
    ?.split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("feeds-locale="))
    ?.slice("feeds-locale=".length);
  if (cookieLocale === "en" || cookieLocale === "sv") return cookieLocale;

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
    entry.language === "en" || entry.language === "sv"
  );
  return firstSupported?.language === "sv" ? "sv" : "en";
}

export function localeCookie(locale: ReaderLocale, secure: boolean): string {
  return `feeds-locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}
