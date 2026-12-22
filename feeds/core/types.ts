/** Unique identifier for a feed source. */
export type FeedID = string;

/** Content type from a response header. */
export type FeedContentType =
  | "application/xml"
  | "application/json"
  | "application/atom+xml"
  | "application/rss+xml"
  | "application/feed+json"
  | "text/xml"
  | "text/json";

/** Feed format, unknown if it cannot be determined. */
export type FeedFormat = "rss" | "atom" | "rdf" | "json" | "unknown";

/** Feed source metadata. */
export interface FeedData {
  /** Unique identifier in form of ulid. */
  id: FeedID;
  /** URL to feed. */
  url: string;
  /** Feed source format. */
  format: FeedFormat;
  /** Feed source title @deprecated */
  title?: string | null;
  /** Response header etag (optional). */
  etag?: string | null;
  /** Response last-modified header (optional) @deprecated */
  lastModified?: string | null;
  /** Timestamp when feed source was last fetched. */
  fetch_timestamp?: string;
  /** Response body. */
  body?: string | null;
}

/** Shape of a stored feed item. */
export interface FeedItem {
  /** Unique identifier (guid, uid, ulid, url, href). */
  id: string;
  /** Foreign key. */
  feed: FeedID;
  /** Title of the feed item. */
  title: string | null;
  /** URL/link for feed item. */
  url: string | undefined;
  /** Date the feed item was published. */
  published?: string;
  /** Date the feed item was updated. */
  updated?: string | null;
  /** Summary for feed item. */
  summary?: string | null;
  /** Content for feed item. */
  content: string | null;
  /** Whether content is HTML or plain text. */
  content_format?: "html" | "text";
}

/** Shape of results returned by `fetchFeedItemsFromURL`. */
export interface FetchResults extends FeedData {
  /** Whether the feed source response was modified. */
  fetch: {
    ok: boolean;
    statusText: string;
    statusCode: number;
    status: "modified" | "not-modified";
    contentType: string | null;
  };
}

/** A parsed feed's format and feedsmith payload. */
export type ParsedFeed = {
  format: "rss" | "atom" | "rdf" | "json";
  feed: object;
};
