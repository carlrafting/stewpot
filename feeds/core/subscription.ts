import { parseFeed } from "feedsmith";
import type { Storage } from "./storage.ts";
import { fetchFeedItemsFromURL, fetchFeedMetadata } from "./fetch.ts";
import { discoverFeed } from "./discovery.ts";
import {
  findFeedByUrl,
  persistFeedSubscription,
  toFeedURL,
} from "./feedinput.ts";
import { mapToFeedItems } from "./itemmapping.ts";
import type { FeedData, FeedItem, ParsedFeed } from "./types.ts";

/** A subscription input that was rejected. */
export class SubscriptionError extends Error {
  /** HTTP status associated with the rejected input. */
  status: number;
  /** Creates an error with a message and HTTP status. */
  constructor(message: string, status: number) {
    super(message);
    this.name = "SubscriptionError";
    this.status = status;
  }
}

/** Thrown when a discovered feed URL must be confirmed. */
export class ConfirmationRequiredError extends Error {
  /** Discovered feed URL awaiting confirmation. */
  url: string;
  /** Creates an error for the discovered URL. */
  constructor(url: string) {
    super("confirmation required");
    this.name = "ConfirmationRequiredError";
    this.url = url;
  }
}

/**
 * Validates input, discovers feeds for hostnames, and subscribes to the feed.
 * Shared by the CLI and the reader.
 */
export async function subscribeToFeed(
  input: unknown,
  feeds: FeedData[],
  store: Storage,
  confirm: (url: URL) => boolean | Promise<boolean>,
): Promise<FeedData | undefined> {
  if (typeof input !== "string" || !input.trim()) {
    throw new SubscriptionError("invalid input format!", 400);
  }
  let url = toFeedURL(input.trim());
  if (!url) throw new SubscriptionError("invalid URL format!", 400);

  if (findFeedByUrl(feeds, url)) {
    throw new SubscriptionError("URL already exists!", 409);
  }

  if (url.pathname === "/") {
    const discovered = await discoverFeed(url.href);
    if (discovered) url = new URL(discovered);
    if (!await confirm(url)) return undefined;
  }

  const metadata = await fetchFeedMetadata(url);
  const { body } = await fetchFeedItemsFromURL(url, metadata);
  if (!body || body.trim() === "") {
    throw new SubscriptionError("no content for feed source", 422);
  }

  let parsed: ParsedFeed;
  try {
    parsed = parseFeed(body);
  } catch {
    throw new SubscriptionError(
      `failed to parse feed ${url.href} - the feed content may be malformed`,
      422,
    );
  }

  const items: FeedItem[] = mapToFeedItems(parsed, body, metadata, url);
  await persistFeedSubscription(store, feeds, metadata, items);
  return metadata;
}
