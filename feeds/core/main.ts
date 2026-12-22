/**
 * Public feed APIs for discovery, parsing, fetching, and subscriptions.
 * @module
 */
export { defineConfig } from "./config.ts";

export type {
  FeedContentType,
  FeedData,
  FeedFormat,
  FeedID,
  FeedItem,
  FetchResults,
  ParsedFeed,
} from "./types.ts";

export { discoverFeed } from "./discovery.ts";

export {
  fetchAllFeeds,
  fetchAndParseFeed,
  fetchFeed,
  fetchFeedItemsFromURL,
  fetchFeedMetadata,
  fetchResponseBodyInChunksFromURL,
} from "./fetch.ts";
export type { FetchedFeed, FetchFeedStatus } from "./fetch.ts";

export {
  findFeedByUrl,
  parseInputToURL,
  persistFeedSubscription,
  resolveFeedInput,
} from "./feedinput.ts";

export { mapToFeedItems } from "./itemmapping.ts";

export {
  ConfirmationRequiredError,
  subscribeToFeed,
  SubscriptionError,
} from "./subscription.ts";
