import type { FsStorage, KvStorage } from "../storage.ts";
import {
  ConfirmationRequiredError,
  type FeedData,
  type FetchFeedStatus,
  subscribeToFeed,
  SubscriptionError,
} from "../main.ts";
import { type ReaderLocale, resolveReaderLocale } from "@stewpot/reader/i18n";
import { resolveReaderTimeZone } from "@stewpot/reader/timezone";
import type { FetchState } from "@stewpot/reader";

interface FeedActionContext {
  feeds: FeedData[];
  store: FsStorage | KvStorage;
  fetchStates: Map<string, FetchState>;
  runFetch(feed: FeedData): Promise<FetchFeedStatus>;
  renderCards(
    only?: FeedData[],
    locale?: ReaderLocale,
    timeZone?: string,
  ): Promise<string>;
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const htmlContentType = { "content-type": "text/html; charset=utf-8" };

function methodNotAllowed(allow: string): Response {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: { allow },
  });
}

export async function handleFeedAction(
  request: Request,
  url: URL,
  { feeds, store, fetchStates, runFetch, renderCards }: FeedActionContext,
): Promise<Response | undefined> {
  if (url.pathname === "/fetch-all") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    try {
      for (const feed of [...feeds]) await runFetch(feed);
      await store.saveFeeds(feeds);
      return new Response(
        await renderCards(
          undefined,
          resolveReaderLocale(request),
          resolveReaderTimeZone(request),
        ),
        { headers: htmlContentType },
      );
    } catch (error) {
      console.error("failed to fetch all feeds", error);
      return new Response("Failed to fetch feeds", { status: 500 });
    }
  }

  const fetchFeedMatch = url.pathname.match(/^\/fetch\/([^/]+)$/);
  if (fetchFeedMatch) {
    if (request.method !== "POST") return methodNotAllowed("POST");
    let id: string;
    try {
      id = decodeURIComponent(fetchFeedMatch[1]);
    } catch {
      return new Response("Feed not found", { status: 404 });
    }
    const feed = feeds.find((entry) => entry.id === id);
    if (!feed) return new Response("Feed not found", { status: 404 });

    try {
      const status = await runFetch(feed);
      if (status === "failed") {
        return new Response("Failed to fetch feed", { status: 502 });
      }
      await store.saveFeeds(feeds);
      const updated = feeds.find((entry) => entry.id === id) ?? feed;
      return new Response(
        await renderCards(
          [updated],
          resolveReaderLocale(request),
          resolveReaderTimeZone(request),
        ),
        { headers: htmlContentType },
      );
    } catch (error) {
      console.error(`failed to fetch feed ${id}`, error);
      return new Response("Failed to fetch feed", { status: 500 });
    }
  }

  if (url.pathname === "/subscribe") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await request.json().catch(() => undefined) as
      | { url?: unknown; confirmedUrl?: unknown }
      | undefined;
    if (!body) return jsonResponse(400, { error: "invalid JSON body" });
    const confirmedUrl = typeof body.confirmedUrl === "string"
      ? body.confirmedUrl
      : undefined;

    try {
      const feed = await subscribeToFeed(
        body.url,
        feeds,
        store,
        (discovered) => {
          if (discovered.href === confirmedUrl) return true;
          throw new ConfirmationRequiredError(discovered.href);
        },
      );
      if (!feed) {
        return jsonResponse(400, { error: "subscription cancelled" });
      }
      return jsonResponse(201, {
        feed,
        html: await renderCards(
          [feed],
          resolveReaderLocale(request),
          resolveReaderTimeZone(request),
        ),
      });
    } catch (error) {
      if (error instanceof ConfirmationRequiredError) {
        return jsonResponse(200, {
          confirmationRequired: true,
          url: error.url,
        });
      }
      if (error instanceof SubscriptionError) {
        return jsonResponse(error.status, { error: error.message });
      }
      console.error("failed to subscribe", error);
      return jsonResponse(502, { error: "failed to fetch feed" });
    }
  }

  if (url.pathname === "/unsubscribe") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await request.json().catch(() => undefined) as
      | { id?: unknown }
      | undefined;
    if (!body) return jsonResponse(400, { error: "invalid JSON body" });
    if (typeof body.id !== "string" || !body.id) {
      return jsonResponse(400, { error: "feed id is required" });
    }

    const feed = feeds.find((entry) => entry.id === body.id);
    if (!feed) return jsonResponse(404, { error: "feed not found" });
    try {
      const updatedFeeds = feeds.filter((entry) => entry.id !== feed.id);
      await store.saveFeeds(updatedFeeds);
      feeds.splice(0, feeds.length, ...updatedFeeds);
      await store.removeItems(feed.id);
      fetchStates.delete(feed.id);
      return jsonResponse(200, { feedId: feed.id });
    } catch (error) {
      console.error(`failed to unsubscribe from feed ${feed.id}`, error);
      return jsonResponse(500, { error: "failed to unsubscribe" });
    }
  }

  return undefined;
}
