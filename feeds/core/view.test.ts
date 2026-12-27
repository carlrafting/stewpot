import { assertEquals } from "@std/assert";
import {
  dayLabel,
  groupByDay,
  htmlToText,
  parseItemKey,
  shortDate,
  sortNewestFirst,
  sparkline,
  timeAgo,
  toItemView,
  toSourceView,
} from "../../reader/view.ts";
import type { FeedData, FeedItem } from "./main.ts";

const now = new Date(2026, 11, 15, 21, 0);
const feed: FeedData = {
  id: "feed-1",
  url: "https://kettle.dev/feed.xml",
  format: "atom",
};
const item = (overrides: Partial<FeedItem> = {}): FeedItem => ({
  id: "item-1",
  feed: "feed-1",
  title: "Streaming responses",
  url: "https://kettle.dev/streaming",
  published: new Date(2026, 11, 15, 20, 41).toISOString(),
  content: "<p>Most of the time you don&rsquo;t need a <em>library</em>.</p>",
  ...overrides,
});

Deno.test("htmlToText strips tags and decodes entities", () => {
  assertEquals(
    htmlToText("<p>One&nbsp;<b>two</b></p><p>three &amp; &#x34;</p>"),
    "One two three & 4",
  );
  assertEquals(htmlToText("<style>p{}</style>hi<script>x()</script>"), "hi");
  assertEquals(htmlToText(null), "");
});

Deno.test("day labels and short dates read naturally", () => {
  assertEquals(dayLabel(new Date(2026, 11, 15, 8), now), "Today · Tue 15 Dec");
  assertEquals(
    dayLabel(new Date(2026, 11, 14, 23), now),
    "Yesterday · Mon 14 Dec",
  );
  assertEquals(dayLabel(new Date(2025, 0, 2), now), "Thu 2 Jan 2025");
  assertEquals(dayLabel(undefined, now), "Undated");
  assertEquals(shortDate(new Date(2026, 11, 15, 9, 30), now), "09:30");
  assertEquals(shortDate(new Date(2026, 11, 13), now), "sun");
  assertEquals(shortDate(new Date(2026, 11, 3), now), "3 dec");
  assertEquals(timeAgo(new Date(now.getTime() - 4 * 60_000), now), "4 min ago");
});

Deno.test("day labels, times, and grouping use the selected timezone", () => {
  const now = new Date("2026-01-01T00:30:00Z");
  const entries = [
    item({ id: "before", published: "2025-12-31T23:45:00Z" }),
    item({ id: "after", published: "2026-01-01T00:15:00Z" }),
  ];
  const views = entries.map((entry) =>
    toItemView(
      entry,
      feed,
      "ink",
      now,
      undefined,
      "en",
      "America/Los_Angeles",
    )
  );

  assertEquals(views[0].time, "15:45");
  assertEquals(
    groupByDay(sortNewestFirst(views), now, "en", "America/Los_Angeles").map(
      (group) => group.label,
    ),
    ["Today · Wed 31 Dec"],
  );
  assertEquals(
    groupByDay(sortNewestFirst(views), now, "en", "UTC").map((group) =>
      group.label
    ),
    ["Today · Thu 1 Jan", "Yesterday · Wed 31 Dec 2025"],
  );
  const frenchDay = new Intl.DateTimeFormat("fr", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "America/Los_Angeles",
  }).format(new Date("2025-12-31T23:45:00Z"));
  assertEquals(
    dayLabel(
      new Date("2025-12-31T23:45:00Z"),
      now,
      "fr",
      "America/Los_Angeles",
    ),
    `${
      new Intl.RelativeTimeFormat("fr", { numeric: "auto" }).format(0, "day")
    } · ${frenchDay}`,
  );
});

Deno.test("date and relative-time labels use the selected reader locale", () => {
  const date = new Date(2026, 11, 15, 20, 41);
  const germanDay = new Intl.DateTimeFormat("de", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
  const germanToday = new Intl.RelativeTimeFormat("de", { numeric: "auto" })
    .format(0, "day");
  assertEquals(dayLabel(date, now, "de"), `${germanToday} · ${germanDay}`);
  assertEquals(dayLabel(undefined, now, "de"), "Ohne Datum");
  assertEquals(
    timeAgo(new Date(now.getTime() - 4 * 60_000), now, "fr"),
    new Intl.RelativeTimeFormat("fr", { numeric: "auto" }).format(
      -4,
      "minute",
    ),
  );

  const view = toItemView(item(), feed, "yellow", now, undefined, "de");
  assertEquals(
    view.time,
    new Intl.DateTimeFormat("de", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
  assertEquals(
    view.longDate,
    new Intl.DateTimeFormat("de", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
});

Deno.test("Persian dates include the year across the Persian new year", () => {
  const now = new Date(2026, 3, 10, 12);
  const previousYear = new Date(2026, 2, 1, 12);
  assertEquals(
    shortDate(previousYear, now, "fa"),
    new Intl.DateTimeFormat("fa", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(previousYear),
  );
});

Deno.test("toItemView builds titles, summaries and reading time", () => {
  const view = toItemView(item(), feed, "yellow", now);
  assertEquals(view.key, "feed-1/item-1");
  assertEquals(view.hostname, "kettle.dev");
  assertEquals(view.time, "20:41");
  assertEquals(view.summary, "Most of the time you don’t need a library.");
  assertEquals(view.minutes, 1);
  const untitled = toItemView(item({ title: null }), feed, "yellow", now);
  assertEquals(untitled.title, "Most of the time you don’t need a library.");
});

Deno.test("items sort newest first and group by day", () => {
  const views = [
    item({ id: "a", published: new Date(2026, 11, 14, 10).toISOString() }),
    item({ id: "b", published: undefined }),
    item({ id: "c", published: new Date(2026, 11, 15, 10).toISOString() }),
  ].map((entry) => toItemView(entry, feed, "ink", now));
  const groups = groupByDay(sortNewestFirst(views), now);
  assertEquals(groups.map((group) => group.label), [
    "Today · Tue 15 Dec",
    "Yesterday · Mon 14 Dec",
    "Undated",
  ]);
});

Deno.test("parseItemKey splits on the first slash only", () => {
  assertEquals(parseItemKey("feed-1/https://a.b/c"), {
    feed: "feed-1",
    id: "https://a.b/c",
  });
  assertEquals(parseItemKey("nope"), undefined);
  assertEquals(parseItemKey(null), undefined);
});

Deno.test("sparkline counts posts per week, scaled", () => {
  const views = [0, 1, 1, 15].map((daysAgo) =>
    toItemView(
      item({
        published: new Date(now.getTime() - daysAgo * 86_400_000)
          .toISOString(),
      }),
      feed,
      "ink",
      now,
    )
  );
  assertEquals(sparkline(views, 4, now), [0, 33, 0, 100]);
});

Deno.test("toSourceView reports fetch state", () => {
  const failed = toSourceView(feed, 0, [], {
    status: "failed",
    at: now,
  }, now);
  assertEquals(failed.state, "failed");
  const never = toSourceView(feed, 1, [], undefined, now);
  assertEquals(never.state, "never");
  assertEquals(never.swatch, "yellow");
});

Deno.test("toItemView uses text worked out beforehand", () => {
  const entry = item({ title: "", summary: "<p>ignored</p>" });
  const view = toItemView(entry, feed, "ink", now, {
    text: "given text",
    words: 460,
  });
  assertEquals(view.title, "given text");
  assertEquals(view.summary, "given text");
  assertEquals(view.minutes, 2);
});
