import type { ReaderItem as FeedItem } from "./types.ts";
import { type ItemText, itemText } from "./view.ts";

interface CachedText {
  summary?: string | null;
  content?: string | null;
  text: ItemText;
}

/** Cache of derived item text, partitioned by feed. */
export class TextCache {
  private readonly feeds = new Map<string, Map<string, CachedText>>();
  private readonly requests = new Map<string, symbol>();

  /** Begin an isolated snapshot of one feed. */
  begin(feedId: string): {
    text: (item: FeedItem) => ItemText;
    commit: () => void;
  } {
    const request = Symbol();
    this.requests.set(feedId, request);
    const previous = this.feeds.get(feedId);
    const seen = new Map<string, CachedText>();
    return {
      text: (item) => {
        let cached = previous?.get(item.id);
        if (
          !cached || cached.summary !== item.summary ||
          cached.content !== item.content
        ) {
          cached = {
            summary: item.summary,
            content: item.content,
            text: itemText(item),
          };
        }
        seen.set(item.id, cached);
        return cached.text;
      },
      commit: () => {
        if (this.requests.get(feedId) === request) {
          this.feeds.set(feedId, seen);
        }
      },
    };
  }

  /** Discard removed subscriptions, including their in-flight snapshots. */
  retainFeeds(feedIds: ReadonlySet<string>): void {
    for (const feedId of this.requests.keys()) {
      if (!feedIds.has(feedId)) {
        this.requests.delete(feedId);
        this.feeds.delete(feedId);
      }
    }
  }
}
