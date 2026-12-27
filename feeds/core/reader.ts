import {
  app as createReader,
  type ReaderAuth,
  type ReaderInfo,
  type ReaderOperations,
} from "@stewpot/reader";
import denoConfig from "../deno.json" with { type: "json" };
import { type FeedData, fetchFeed } from "./main.ts";
import { feedsToOpml, importOpml } from "./opml.ts";
import { handleFeedAction } from "./reader/actions.ts";
import type { FsStorage, KvStorage } from "./storage.ts";
import { type ReaderUpgrader, UpgradeError } from "./upgrade.ts";

export type { ReaderAuth, ReaderInfo };

export function app(
  feeds: FeedData[],
  store: FsStorage | KvStorage,
  auth?: ReaderAuth,
  info: ReaderInfo = {},
  upgrader?: ReaderUpgrader,
): Promise<Deno.ServeDefaultExport> {
  const operations: ReaderOperations<FeedData> = {
    fetchFeed: (feed) => fetchFeed(feed, feeds, store),
    handleAction: (request, url, context) =>
      handleFeedAction(request, url, { ...context, feeds, store }),
    exportOpml: () => feedsToOpml(feeds),
    importOpml: (xml) => importOpml(xml, feeds, store),
    upgradeError: (error) => error instanceof UpgradeError ? error : undefined,
  };
  return createReader(
    feeds,
    store,
    operations,
    denoConfig,
    auth,
    info,
    upgrader,
  );
}

export default app;
