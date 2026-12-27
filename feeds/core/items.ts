import { ulid } from "@std/ulid";
import {
  detectAtomFeed,
  detectJsonFeed,
  detectRdfFeed,
  detectRssFeed,
  parseAtomFeed,
  parseJsonFeed,
  parseRdfFeed,
  parseRssFeed,
} from "feedsmith";
import type { FeedData, FeedFormat, FeedItem, ParsedFeed } from "./types.ts";

/** Detects the feed format from its serialized body. */
export function detectFeedFormat(value: string): FeedFormat {
  if (detectAtomFeed(value)) return "atom";
  if (detectRdfFeed(value)) return "rdf";
  if (detectRssFeed(value)) return "rss";
  if (detectJsonFeed(value)) return "json";
  return "unknown";
}

/**
 * Maps a parsed feed's serialized body into stored feed items.
 *
 * @param parsed parsed feed from feedsmith
 * @param content response body content
 * @param metadata FeedData
 * @param _url feed source URL instance. Currently unused; kept so existing callers keep working.
 */
export function mapToFeedItems(
  parsed: ParsedFeed,
  content: string,
  metadata: FeedData,
  _url: URL,
): FeedItem[] {
  const items: FeedItem[] = [];

  if (parsed.format === "rss") {
    const rss = parseRssFeed(content);
    if (rss?.items) {
      for (const item of rss.items) {
        items.push({
          id: item.guid?.value ?? ulid(),
          feed: metadata.id,
          title: item.title ?? null,
          content: item.description ?? null,
          url: item?.link,
          published: item?.pubDate,
        });
      }
    }
  }

  if (parsed.format === "rdf") {
    const rdf = parseRdfFeed(content);
    if (rdf?.items) {
      for (const item of rdf.items) {
        items.push({
          id: item.link ?? ulid(),
          feed: metadata.id,
          title: item.title ?? null,
          content: item.description ?? null,
          url: item.link,
        });
      }
    }
  }

  if (parsed.format === "atom") {
    const atom = parseAtomFeed(content);
    if (atom?.entries) {
      for (const entry of atom.entries) {
        items.push({
          id: entry?.id ?? ulid(),
          feed: metadata.id,
          title: entry?.title ?? null,
          summary: entry?.summary ?? null,
          content: entry?.content ?? null,
          content_format: "html",
          url: entry?.links?.[0].href,
          published: entry?.published,
          updated: entry?.updated,
        });
      }
    }
  }

  if (parsed.format === "json") {
    const json = parseJsonFeed(content);
    if (json?.items) {
      for (const item of json.items) {
        items.push({
          id: item?.id ?? ulid(),
          feed: metadata.id,
          title: item?.title ?? "",
          url: item?.url,
          content: item?.content_text ?? item?.content_html ?? null,
          content_format: item?.content_text
            ? "text"
            : item?.content_html
            ? "html"
            : undefined,
          published: item?.date_published,
        });
      }
    }
  }

  return items;
}
