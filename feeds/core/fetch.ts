import * as colors from "@std/fmt/colors";
import { ulid } from "@std/ulid";
import { parseFeed } from "feedsmith";
import type { Storage } from "./storage.ts";
import { detectFeedFormat, mapToFeedItems } from "./itemmapping.ts";
import type {
  FeedData,
  FeedFormat,
  FeedID,
  FetchResults,
  ParsedFeed,
} from "./types.ts";

/**
 * Fetches metadata for a feed source.
 *
 * @param url URL instance to fetch metadata from
 */
export async function fetchFeedMetadata(url: URL): Promise<FeedData> {
  const id: FeedID = ulid();
  const response: Response = await fetch(url);
  const timestamp: Temporal.Instant = Temporal.Now.instant();

  if (!response.ok) {
    throw new Error(`failed to fetch feed from ${url.href}`);
  }

  const fetch_timestamp: string = timestamp.toString();
  const headers = response.headers;
  const etag = headers.get("etag");
  const text = await response.text();
  const format: FeedFormat = detectFeedFormat(text);

  return {
    id,
    url: url.href,
    fetch_timestamp,
    etag,
    format,
  };
}

/** Fetches feed items and response metadata from a URL. */
export async function fetchFeedItemsFromURL(
  url: URL,
  data: FeedData,
): Promise<FetchResults> {
  const id = data.id;
  const response = await fetch(url);
  const ok = response.ok;
  const statusCode = response.status;
  const statusText = response.statusText;
  const body = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const format: FeedFormat = detectFeedFormat(body);
  const etag = response.headers.get("etag");
  const lastModified = response.headers.get("last-modified");

  return {
    id,
    url: url.href,
    format,
    etag,
    lastModified,
    body,
    fetch: {
      ok,
      statusCode,
      statusText,
      contentType,
      status: "modified",
    },
  };
}

/** Streams decoded response body chunks from a URL. */
export async function* fetchResponseBodyInChunksFromURL(
  url: URL,
): AsyncGenerator<string> {
  const response = await fetch(url);
  const body = response.body;
  const decoder = new TextDecoder("utf-8");
  if (!body) {
    throw new Error("response does not have a body");
  }
  for await (const chunk of body) {
    yield decoder.decode(chunk, { stream: true });
  }
}

/** Raw successful fetch result, prior to mapping into stored feed items. */
export type FetchedFeed = {
  metadata: FeedData;
  parsed: ParsedFeed;
  body: string;
  url: URL;
};

/** Fetches and parses a feed, returning undefined on fetch or parse failure. */
export async function fetchAndParseFeed(
  feed: FeedData,
): Promise<FetchedFeed | undefined> {
  const result = await fetchAndParseFeedResult(feed);
  return result === "not-modified" ? undefined : result;
}

async function fetchAndParseFeedResult(
  feed: FeedData,
): Promise<FetchedFeed | "not-modified" | undefined> {
  let url: URL;

  try {
    url = new URL(feed.url);
  } catch {
    console.error(
      colors.red("error"),
      `invalid url "${feed.url}" - urls must include a scheme e.g. https://example.com/feed.xml`,
    );
    return;
  }

  let metadata: FeedData;
  try {
    metadata = {
      ...await fetchFeedMetadata(url),
      id: feed.id,
    };
  } catch (error) {
    console.error(
      colors.red("error"),
      `failed to fetch metadata for ${feed.url}`,
      error,
    );
    return;
  }

  let results: FetchResults;
  try {
    results = await fetchFeedItemsFromURL(url, feed);
  } catch (error) {
    console.error(
      colors.red("error"),
      `failed to fetch ${feed.url}`,
      error,
    );
    return;
  }

  if (results.fetch.status === "not-modified") return "not-modified";
  if (!results.fetch.ok) {
    console.error(
      colors.red("error"),
      `failed to fetch ${feed.url}: ${results.fetch.statusCode} ${results.fetch.statusText}`,
    );
    return;
  }
  if (!results.body) {
    console.error(
      colors.red("error"),
      `empty response body for ${feed.url} - the feed may be broken or temporarily unavailable`,
    );
    return;
  }

  try {
    const parsed = parseFeed(results.body);
    return { metadata, parsed, body: results.body, url };
  } catch (error) {
    console.error(
      colors.red("error"),
      `failed to parse feed ${feed.url} - the feed content may be malformed`,
      error,
    );
    return;
  }
}

/** Outcome of fetching a feed. */
export type FetchFeedStatus = "updated" | "not-modified" | "failed";

/** Fetches one feed and persists its parsed items. */
export async function fetchFeed(
  feed: FeedData,
  feeds: FeedData[],
  store: Pick<Storage, "saveItems">,
): Promise<FetchFeedStatus> {
  const result = await fetchAndParseFeedResult(feed);
  if (!result) return "failed";
  if (result === "not-modified") return "not-modified";

  const items = mapToFeedItems(
    result.parsed,
    result.body,
    result.metadata,
    result.url,
  );
  const feedIndex = feeds.findIndex((entry) => entry.id === feed.id);
  if (feedIndex === -1) {
    throw new Error(`feed not found: ${feed.id}`);
  }
  feeds[feedIndex] = { ...feed, ...result.metadata };
  await store.saveItems(feed.id, items, feeds);
  console.log(
    colors.green("ok"),
    `saved feed items for ${result.url.hostname}`,
  );
  return "updated";
}

/** Fetches subscribed feeds sequentially. */
export async function fetchAllFeeds(
  feeds: FeedData[],
  store: Pick<Storage, "saveItems">,
): Promise<void> {
  for (const feed of feeds) {
    await fetchFeed(feed, feeds, store);
  }
}
