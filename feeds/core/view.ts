/**
 * View helpers for the reader web app: turn stored feeds and items into the
 * plain data the templates render. Kept free of I/O so it is easy to test.
 *
 * @module
 */
import type { FeedData, FeedItem } from "./main.ts";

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

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const pad = (n: number) => String(n).padStart(2, "0");

/** Parses a stored item date; returns undefined when missing or invalid. */
export function parseDate(value: string | null | undefined): Date | undefined {
  if (!value) return;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const dayDiff = (date: Date, now: Date) =>
  Math.round(
    (startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000,
  );

/** "Tue 15 Dec", with the year when it isn't the current one. */
export function formatDay(date: Date, now = new Date()): string {
  const day = `${weekdays[date.getDay()]} ${date.getDate()} ${
    months[date.getMonth()]
  }`;
  return date.getFullYear() === now.getFullYear()
    ? day
    : `${day} ${date.getFullYear()}`;
}

/** Day heading for the river: "Today · Tue 15 Dec". */
export function dayLabel(date: Date | undefined, now = new Date()): string {
  if (!date) return "Undated";
  const diff = dayDiff(date, now);
  const day = formatDay(date, now);
  if (diff === 0) return `Today · ${day}`;
  if (diff === 1) return `Yesterday · ${day}`;
  return day;
}

/** Short date for lists: "20:41" today, "mon" this week, else "3 dec". */
export function shortDate(date: Date | undefined, now = new Date()): string {
  if (!date) return "";
  const diff = dayDiff(date, now);
  if (diff === 0) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (diff > 0 && diff < 7) return weekdays[date.getDay()].toLowerCase();
  const day = `${date.getDate()} ${months[date.getMonth()].toLowerCase()}`;
  return date.getFullYear() === now.getFullYear()
    ? day
    : `${day} ${date.getFullYear()}`;
}

/** "4 min ago", "3 h ago", "2 days ago". */
export function timeAgo(date: Date | undefined, now = new Date()): string {
  if (!date) return "";
  const seconds = Math.max(0, (now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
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
    time: date ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : "",
    shortDate: shortDate(date, now),
    longDate: date
      ? `${formatDay(date, now)}, ${pad(date.getHours())}:${
        pad(date.getMinutes())
      }`
      : "",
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
export function groupByDay(items: ItemView[], now = new Date()): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of items) {
    const label = dayLabel(item.date, now);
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
      ? `${formatDay(fetchedAt, now)}, ${pad(fetchedAt.getHours())}:${
        pad(fetchedAt.getMinutes())
      }`
      : undefined,
    fetchedAgo: fetchedAt ? timeAgo(fetchedAt, now) : undefined,
    state: "ok",
    stateLabel: "",
    sparkline: sparkline(items, 8, now),
    latest: sorted.slice(0, 3),
  };
  if (state?.status === "failed") {
    view.state = "failed";
    view.stateLabel = "failed";
    view.failedAt = `${formatDay(state.at, now)}, ${pad(state.at.getHours())}:${
      pad(state.at.getMinutes())
    }`;
  } else if (state?.status === "not-modified") {
    view.state = "no-change";
    view.stateLabel = "no change";
  } else if (!fetchedAt && items.length === 0) {
    view.state = "never";
    view.stateLabel = "not fetched";
  } else {
    const newest = sorted[0]?.date;
    view.stateLabel = newest ? `latest ${shortDate(newest, now)}` : "no items";
  }
  return view;
}

const escapeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const escapeText = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Builds the document shown in the reading pane's sandboxed iframe. Feed HTML
 * is untrusted, so it never runs in the reader's own page: the iframe has no
 * scripts and no same-origin access, and links open in a new tab.
 */
export function articleDocument(
  item: FeedItem,
  view: ItemView,
): string {
  const body = item.content ?? item.summary ?? "";
  const base = item.url && /^https?:/i.test(item.url)
    ? ` href="${escapeAttribute(item.url)}"`
    : "";
  const meta = [view.longDate, view.minutes ? `${view.minutes} min read` : ""]
    .filter(Boolean).join(" · ");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="content-security-policy" content="default-src 'none'; img-src * data:; media-src *; style-src 'unsafe-inline'; font-src *">
<base${base} target="_blank">
<style>${articleStyles}</style></head>
<body><article>
<h1>${escapeText(view.title)}</h1>
${meta ? `<p class="by">${escapeText(meta)}</p>` : ""}
<div class="body">${body}</div>
</article></body></html>`;
}

const articleStyles = `
:root{color-scheme:light dark;--ink:light-dark(#1d2127,#f2efe9);--text:light-dark(#2a2f36,#d9d6d0);--dim:light-dark(#62666d,#9a9ea5);--rule:light-dark(#d9d4ca,#343a42);--link:light-dark(#0b5f86,#7cc8ee);--quote:#e0ba4b;
--serif:Charter,"Bitstream Charter","Iowan Old Style","Sitka Text",Cambria,Georgia,serif;--mono:"JetBrains Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace}
html{background:transparent}
body{margin:0;padding-block:0.5rem 4rem;padding-inline:3rem;color:var(--text);font:1.125rem/1.62 var(--serif);overflow-wrap:break-word}
article{max-inline-size:38em}
h1{font:700 2rem/1.18 var(--serif);letter-spacing:-.01em;color:var(--ink);margin-block:0 0.75rem;margin-inline:0}
.by{font:0.75rem var(--mono);color:var(--dim);margin-block:0 1.625rem;margin-inline:0}
.body>*:first-child{margin-block-start:0}
p,ul,ol,figure,pre,table{margin-block:0 1.125rem;margin-inline:0}
h2,h3,h4{color:var(--ink);line-height:1.25;margin-block:1.75rem 0.75rem;margin-inline:0}
a{color:var(--link);text-underline-offset:2px}
img,video,iframe{max-inline-size:100%;block-size:auto}
blockquote{border-inline-start:3px solid var(--quote);margin-block:0 1.125rem;margin-inline:0;padding-block:0.125rem;padding-inline:1.125rem 0;font-style:italic;color:var(--ink)}
pre,code{font-family:var(--mono);font-size:.82em}
pre{overflow:auto;padding-block:0.75rem;padding-inline:0.875rem;border:1px solid var(--rule);border-radius:0.1875rem}
hr{border:0;border-block-start:1px solid var(--rule);margin-block:1.75rem;margin-inline:0}
table{border-collapse:collapse}td,th{border:1px solid var(--rule);padding-block:0.25rem;padding-inline:0.5rem}
@media (width<=47.5rem){body{padding-block:0.25rem 3rem;padding-inline:1.25rem}h1{font-size:1.75rem}}
`;
