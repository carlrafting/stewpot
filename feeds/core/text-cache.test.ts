import {
  assertEquals,
  assertNotStrictEquals,
  assertStrictEquals,
} from "@std/assert";
import { spy } from "@std/testing/mock";
import type { FeedItem } from "./main.ts";
import { TextCache } from "../../reader/text-cache.ts";

const item = (id: string, content: string): FeedItem => ({
  id,
  feed: "feed",
  title: id,
  url: undefined,
  content,
});

Deno.test("text cache refreshes only the requested feed", () => {
  const cache = new TextCache();
  const first = item("one", "<p>First</p>");
  const other = item("two", "<p>Other</p>");
  const feedA = cache.begin("a");
  const firstText = feedA.text(first);
  feedA.commit();
  const feedB = cache.begin("b");
  const otherText = feedB.text(other);
  feedB.commit();

  {
    using iterations = spy(Map.prototype, Symbol.iterator);
    const refreshed = cache.begin("a");
    assertStrictEquals(refreshed.text(first), firstText);
    refreshed.commit();
    assertEquals(iterations.calls.length, 0);
  }

  const unchanged = cache.begin("b");
  assertStrictEquals(unchanged.text(other), otherText);
  unchanged.commit();

  const changed = cache.begin("a");
  const changedText = changed.text(item("one", "<p>Changed</p>"));
  assertEquals(changedText.text, "Changed");
  assertNotStrictEquals(changedText, firstText);
  changed.commit();

  const summaryChanged = cache.begin("a");
  const summarized = { ...first, content: "<p>Changed</p>", summary: "Short" };
  const summaryText = summaryChanged.text(summarized);
  assertEquals(summaryText.text, "Short");
  assertNotStrictEquals(summaryText, changedText);
  summaryChanged.commit();

  cache.begin("a").commit();
  const restored = cache.begin("a");
  assertNotStrictEquals(restored.text(summarized), summaryText);
  restored.commit();
});

Deno.test("newer snapshots keep their cached text when older ones finish", () => {
  const cache = new TextCache();
  const older = cache.begin("a");
  const newer = cache.begin("a");
  const latest = item("one", "new");
  const latestText = newer.text(latest);
  newer.commit();
  older.text(item("one", "old"));
  older.commit();

  const next = cache.begin("a");
  assertStrictEquals(next.text(latest), latestText);
  next.commit();
});

Deno.test("text cache discards removed feeds and invalidates their snapshots", () => {
  const cache = new TextCache();
  const entry = item("one", "text");
  const existing = cache.begin("a");
  const oldText = existing.text(entry);
  existing.commit();
  const pending = cache.begin("a");
  pending.text(entry);
  const other = cache.begin("b");
  const otherText = other.text(entry);
  other.commit();

  cache.retainFeeds(new Set(["b"]));
  pending.commit();

  const next = cache.begin("a");
  assertNotStrictEquals(next.text(entry), oldText);
  next.commit();
  const retained = cache.begin("b");
  assertStrictEquals(retained.text(entry), otherText);
  retained.commit();
});
