/**
 * View helpers for the reader web app: turn stored feeds and items into the
 * plain data the templates render. Kept free of I/O so it is easy to test.
 *
 * @module
 */
import type { FeedData, FeedItem } from "./main.ts";
import { getTranslations, type ReaderLocale } from "./i18n.ts";

/** Swatch colours, assigned to sources in subscription order. */
export const swatches = [
  "green",
  "yellow",
  "blue",
  "red",
  "ink",
  "hollow",
] as const;

/** Outcome of the last fetch of a feed while this reader has been running. */
export interface FetchState {
  status: "updated" | "not-modified" | "failed";
  at: Date;
}

/** A subscribed feed, as the sidebar, source cards and headers show it. */
export interface SourceView {
  id: string;
  url: string;
  hostname: string;
  format: string;
  swatch: string;
  itemCount: number;
  fetched?: string;
  fetchedAgo?: string;
  state: "ok" | "no-change" | "failed" | "never";
  stateLabel: string;
  failedAt?: string;
  sparkline: number[];
  latest: ItemView[];
}

/** One item in the river, or opened in the reading pane. */
export interface ItemView {
  key: string;
  feedId: string;
  title: string;
  url?: string;
  hostname: string;
  swatch: string;
  format: string;
  date?: Date;
  time: string;
  shortDate: string;
  longDate: string;
  summary: string;
  minutes?: number;
}

/** A day heading in the river with its items. */
export interface DayGroup {
  label: string;
  items: ItemView[];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Parses a stored item date; returns undefined when missing or invalid. */
export function parseDate(value: string | null | undefined): Date | undefined {
  if (!value) return;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const dateParts = (
  date: Date,
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timeZone: string,
): Record<string, string> =>
  Object.fromEntries(
    new Intl.DateTimeFormat(locale, { ...options, timeZone })
      .formatToParts(date)
      .map(({ type, value }) => [type, value] as const),
  );

const dayNumber = (date: Date, timeZone: string) => {
  const { year, month, day } = dateParts(
    date,
    "en-US",
    { year: "numeric", month: "numeric", day: "numeric" },
    timeZone,
  );
  return Date.UTC(Number(year), Number(month) - 1, Number(day));
};

const dayDiff = (date: Date, now: Date, timeZone: string) =>
  Math.round(
    (dayNumber(now, timeZone) - dayNumber(date, timeZone)) / 86_400_000,
  );

const sameYear = (
  date: Date,
  now: Date,
  locale: ReaderLocale,
  timeZone: string,
): boolean => {
  if (locale !== "fa" && locale !== "ar") {
    const options = { year: "numeric" } as const;
    return dateParts(date, "en-US", options, timeZone).year ===
      dateParts(now, "en-US", options, timeZone).year;
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    timeZone,
  });
  return formatter.format(date) === formatter.format(now);
};

/** Formats a date in the reader's locale. */
export function formatDay(
  date: Date,
  now = new Date(),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  if (locale === "en") {
    const formatted = dateParts(
      date,
      "en-US",
      {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      },
      timeZone,
    );
    const day = `${formatted.weekday} ${formatted.day} ${formatted.month}`;
    return sameYear(date, now, locale, timeZone)
      ? day
      : `${day} ${formatted.year}`;
  }
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone,
  };
  if (!sameYear(date, now, locale, timeZone)) options.year = "numeric";
  return new Intl.DateTimeFormat(locale, options).format(date);
}

/** Day heading for the river, localized to the reader's language. */
export function dayLabel(
  date: Date | undefined,
  now = new Date(),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  if (!date) return getTranslations(locale).undated;
  const diff = dayDiff(date, now, timeZone);
  const day = formatDay(date, now, locale, timeZone);
  if (diff === 0 || diff === 1) {
    const relative = locale === "en"
      ? diff === 0 ? "Today" : "Yesterday"
      : new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
        -diff,
        "day",
      );
    return `${relative} · ${day}`;
  }
  return day;
}

/** Short date for lists, formatted in the reader's locale. */
export function shortDate(
  date: Date | undefined,
  now = new Date(),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  if (!date) return "";
  const diff = dayDiff(date, now, timeZone);
  if (diff === 0) return formatTime(date, locale, timeZone);
  if (locale === "en") {
    if (diff > 0 && diff < 7) {
      return dateParts(date, "en-US", { weekday: "short" }, timeZone).weekday
        .toLowerCase();
    }
    const formatted = dateParts(
      date,
      "en-US",
      { day: "numeric", month: "short", year: "numeric" },
      timeZone,
    );
    const day = `${formatted.day} ${formatted.month.toLowerCase()}`;
    return sameYear(date, now, locale, timeZone)
      ? day
      : `${day} ${formatted.year}`;
  }
  const options: Intl.DateTimeFormatOptions = diff > 0 && diff < 7
    ? { weekday: "short" }
    : { day: "numeric", month: "short" };
  if (!(diff > 0 && diff < 7) && !sameYear(date, now, locale, timeZone)) {
    options.year = "numeric";
  }
  options.timeZone = timeZone;
  return new Intl.DateTimeFormat(locale, options).format(date);
}

/** Relative time formatted in the reader's locale. */
export function timeAgo(
  date: Date | undefined,
  now = new Date(),
  locale: ReaderLocale = "en",
): string {
  if (!date) return "";
  const seconds = Math.max(0, (now.getTime() - date.getTime()) / 1000);
  if (locale !== "en") {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    if (seconds < 60) return relative.format(0, "second");
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return relative.format(-minutes, "minute");
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return relative.format(-hours, "hour");
    return relative.format(-Math.floor(hours / 24), "day");
  }
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

function formatTime(
  date: Date,
  locale: ReaderLocale,
  timeZone: string,
): string {
  if (locale === "en") {
    const { hour, minute } = dateParts(
      date,
      "en-GB",
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
      timeZone,
    );
    return `${pad(Number(hour))}:${minute}`;
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);
}

function formatDateTime(
  date: Date,
  now: Date,
  locale: ReaderLocale,
  timeZone: string,
): string {
  if (locale === "en") {
    return `${formatDay(date, now, locale, timeZone)}, ${
      formatTime(date, locale, timeZone)
    }`;
  }
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  };
  if (!sameYear(date, now, locale, timeZone)) options.year = "numeric";
  return new Intl.DateTimeFormat(locale, options).format(date);
}

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

/** Turns feed HTML into plain text for summaries and word counts. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<\/?(p|div|br|hr|li|h[1-6]|blockquote|pre|tr|td|th|ul|ol|figure|figcaption|section|article|header|footer|img)\b[^>]*>/gi,
      " ",
    )
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ref: string) => {
      if (ref[0] === "#") {
        const code = ref[1].toLowerCase() === "x"
          ? parseInt(ref.slice(2), 16)
          : parseInt(ref.slice(1), 10);
        return code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return entities[ref.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

const truncate = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;

const hostnameOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

/** Key used in URLs to open an item: `<feed id>/<item id>`. */
export const itemKey = (item: Pick<FeedItem, "feed" | "id">) =>
  `${item.feed}/${item.id}`;

/** Splits an item key back into feed and item id. */
export function parseItemKey(
  key: string | null,
): { feed: string; id: string } | undefined {
  if (!key) return;
  const slash = key.indexOf("/");
  if (slash < 1) return;
  return { feed: key.slice(0, slash), id: key.slice(slash + 1) };
}

/** Plain text of an item, for its summary and reading time. */
export interface ItemText {
  /** text of the summary, or of the content when there is no summary */
  text: string;
  /** words in the content, or in the summary when there is no content */
  words: number;
}

/** Works out an item's plain text; the slow part of building its view. */
export function itemText(
  item: Pick<FeedItem, "summary" | "content">,
): ItemText {
  return {
    text: htmlToText(item.summary ?? item.content),
    words: htmlToText(item.content ?? item.summary).split(" ").length,
  };
}

/**
 * Builds the view of an item.
 *
 * @param text - the item's text from {@linkcode itemText}, when already known
 */
export function toItemView(
  item: FeedItem,
  feed: FeedData,
  swatch: string,
  now = new Date(),
  { text, words }: ItemText = itemText(item),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): ItemView {
  const date = parseDate(item.published ?? item.updated);
  return {
    key: itemKey(item),
    feedId: feed.id,
    title: item.title?.trim() || truncate(text, 80) || "Untitled",
    // Only web links: an item's url is feed data and could be `javascript:`.
    url: item.url && /^https?:\/\//i.test(item.url) ? item.url : undefined,
    hostname: hostnameOf(feed.url),
    swatch,
    format: feed.format,
    date,
    time: date ? formatTime(date, locale, timeZone) : "",
    shortDate: shortDate(date, now, locale, timeZone),
    longDate: date ? formatDateTime(date, now, locale, timeZone) : "",
    summary: truncate(text, 240),
    minutes: words > 1 ? Math.max(1, Math.round(words / 230)) : undefined,
  };
}

/** Sorts items newest first; undated items go last. */
export function sortNewestFirst(items: ItemView[]): ItemView[] {
  return items.toSorted((a, b) =>
    (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity)
  );
}

/** Groups sorted items by day for the river. */
export function groupByDay(
  items: ItemView[],
  now = new Date(),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of items) {
    const label = dayLabel(item.date, now, locale, timeZone);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

/** Items per week over the last `weeks` weeks, oldest first, scaled 0–100. */
export function sparkline(
  items: ItemView[],
  weeks = 8,
  now = new Date(),
): number[] {
  const counts = new Array<number>(weeks).fill(0);
  for (const item of items) {
    if (!item.date) continue;
    const age = Math.floor((now.getTime() - item.date.getTime()) / 604_800_000);
    if (age >= 0 && age < weeks) counts[weeks - 1 - age]++;
  }
  const max = Math.max(...counts);
  return counts.map((count) => max ? Math.round((count / max) * 100) : 0);
}

/** Builds the view of a source, from its items (already as views). */
export function toSourceView(
  feed: FeedData,
  index: number,
  items: ItemView[],
  state: FetchState | undefined,
  now = new Date(),
  locale: ReaderLocale = "en",
  timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): SourceView {
  const fetchedAt = parseDate(feed.fetch_timestamp);
  const sorted = sortNewestFirst(items);
  const view: SourceView = {
    id: feed.id,
    url: feed.url,
    hostname: hostnameOf(feed.url),
    format: feed.format,
    swatch: swatches[index % swatches.length],
    itemCount: items.length,
    fetched: fetchedAt
      ? formatDateTime(fetchedAt, now, locale, timeZone)
      : undefined,
    fetchedAgo: fetchedAt ? timeAgo(fetchedAt, now, locale) : undefined,
    state: "ok",
    stateLabel: "",
    sparkline: sparkline(items, 8, now),
    latest: sorted.slice(0, 3),
  };
  if (state?.status === "failed") {
    view.state = "failed";
    view.stateLabel = getTranslations(locale).failed;
    view.failedAt = formatDateTime(state.at, now, locale, timeZone);
  } else if (state?.status === "not-modified") {
    view.state = "no-change";
    view.stateLabel = getTranslations(locale).no_change;
  } else if (!fetchedAt && items.length === 0) {
    view.state = "never";
    view.stateLabel = getTranslations(locale).not_fetched_yet;
  } else {
    const newest = sorted[0]?.date;
    view.stateLabel = newest
      ? `${getTranslations(locale).latest} ${
        shortDate(newest, now, locale, timeZone)
      }`
      : getTranslations(locale).no_items;
  }
  return view;
}
