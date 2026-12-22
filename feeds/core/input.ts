import * as colors from "@std/fmt/colors";
import type { FeedData, FeedItem } from "./types.ts";
import type { Storage } from "./storage.ts";

/** Parses a feed input and returns a URL instance. */
export function parseInputToURL(input: string): URL | undefined {
  const url = toFeedURL(input);
  if (!url) console.error(colors.red("error"), "invalid URL format!");
  return url;
}

export function toFeedURL(input: string): URL | undefined {
  if (!input.startsWith("http://") && !input.startsWith("https://")) {
    input = `https://${input}`;
  }
  try {
    return new URL(input);
  } catch {
    return undefined;
  }
}

/** Resolves a feed input string to a URL, adding HTTPS when needed. */
export function resolveFeedInput(
  input: string | number | undefined,
): URL | undefined {
  if (typeof input !== "string" || !input.trim()) return;
  return parseInputToURL(input.trim());
}

/** Finds a subscription by exact URL or matching hostname. */
export function findFeedByUrl(
  feeds: FeedData[],
  value: URL | string | undefined,
): FeedData | undefined {
  const url = typeof value === "string" ? toFeedURL(value.trim()) : value;
  if (!url) return undefined;

  return feeds.find((feed) => {
    try {
      const current = new URL(feed.url);
      return current.href === url.href || current.hostname === url.hostname;
    } catch {
      return false;
    }
  });
}

/** Adds a subscription and persists its metadata and items. */
export async function persistFeedSubscription(
  store: Storage,
  feeds: FeedData[],
  metadata: FeedData,
  items: FeedItem[],
): Promise<void> {
  feeds.push(metadata);
  await store.saveFeeds(feeds);
  await store.saveItems(metadata.id, items, feeds);
}
