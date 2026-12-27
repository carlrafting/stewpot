import {
  app as createReader,
  type ReaderAuth,
  type ReaderOperations,
} from "@stewpot/reader";
import denoConfig from "../deno.json" with { type: "json" };
import {
  ConfirmationRequiredError,
  type FeedData,
  fetchAllFeeds,
  fetchFeed,
  subscribeToFeed,
  SubscriptionError,
} from "./main.ts";
import { feedsToOpml, importOpml } from "./opml.ts";
import type { FsStorage, KvStorage } from "./storage.ts";

export type { ReaderAuth };

export function app(
  feeds: FeedData[],
  store: FsStorage | KvStorage,
  auth?: ReaderAuth,
): Promise<Deno.ServeDefaultExport> {
  const operations: ReaderOperations<FeedData> = {
    fetchAll: () => fetchAllFeeds(feeds, store),
    fetchFeed: (feed) => fetchFeed(feed, feeds, store),
    async subscribe(input, confirmedUrl) {
      try {
        const feed = await subscribeToFeed(
          input,
          feeds,
          store,
          (discovered) => {
            if (discovered.href === confirmedUrl) return true;
            throw new ConfirmationRequiredError(discovered.href);
          },
        );
        return feed ? { kind: "subscribed", feed } : { kind: "cancelled" };
      } catch (error) {
        if (error instanceof ConfirmationRequiredError) {
          return { kind: "confirmation", url: error.url };
        }
        if (error instanceof SubscriptionError) {
          return {
            kind: "error",
            status: error.status,
            message: error.message,
          };
        }
        throw error;
      }
    },
    exportOpml: () => feedsToOpml(feeds),
    importOpml: (xml) => importOpml(xml, feeds, store),
  };
  return createReader(feeds, store, operations, denoConfig, auth);
}

export default app;
