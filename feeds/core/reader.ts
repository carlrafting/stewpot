import vento from "ventojs/mod.js";
import { UrlLoader } from "ventojs/loaders/url.js";
import type { FsStorage, KvStorage } from "./storage.ts";
import denoConfig from "../deno.json" with { type: "json" };
import {
  ConfirmationRequiredError,
  type FeedData,
  fetchAllFeeds,
  fetchFeed,
  subscribeToFeed,
  SubscriptionError,
} from "./main.ts";
import {
  getTranslations,
  localeCookie,
  type ReaderLocale,
  resolveReaderLocale,
} from "./i18n.ts";
import { feedsToOpml, importOpml } from "./opml.ts";

export interface ReaderAuth {
  username: string;
  password: string;
}

const htmlContentType = {
  "content-type": "text/html; charset=utf-8",
};

const readerAssetContentTypes = {
  icon: "image/svg+xml; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  locale: "application/json; charset=utf-8",
};

const readerAssetUrls = {
  icon: new URL("../assets/rss-icon.svg", import.meta.url),
  css: new URL("../assets/styles.css", import.meta.url),
  js: new URL("../assets/reader.js", import.meta.url),
  localeEn: new URL("../assets/locales/en.json", import.meta.url),
  localeSv: new URL("../assets/locales/sv.json", import.meta.url),
};

const opmlContentTypes = ["application/xml", "text/xml", "text/x-opml"];
const maxImportBytes = 1024 * 1024;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const loadAsset = async (url: URL) => {
  if (url.protocol === "file:") return await Deno.readTextFile(url);

  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`failed to load reader asset ${url}`);
  }
  return await response.text();
};

export async function app(
  feeds: FeedData[],
  store: FsStorage | KvStorage,
  auth?: ReaderAuth,
): Promise<Deno.ServeDefaultExport> {
  const [icon, css, js, localeEn, localeSv] = await Promise.all([
    loadAsset(readerAssetUrls.icon),
    loadAsset(readerAssetUrls.css),
    loadAsset(readerAssetUrls.js),
    loadAsset(readerAssetUrls.localeEn),
    loadAsset(readerAssetUrls.localeSv),
  ]);
  const readerAssets = { icon, css, js, localeEn, localeSv };

  const templates = vento({
    includes: new UrlLoader(new URL("../templates/", import.meta.url)),
    autoescape: true,
  });
  let expectedCredentials: string | undefined;
  if (auth) {
    const bytes = new TextEncoder().encode(`${auth.username}:${auth.password}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    expectedCredentials = btoa(binary);
  }

  const toPageFeed = async (feed: FeedData, locale: ReaderLocale) => {
    const items = await store.loadItems(feed.id);
    const translations = getTranslations(locale);
    return {
      ...feed,
      hostname: new URL(feed.url).hostname,
      items,
      itemCountLabel: `${items.length} ${
        items.length === 1 ? translations.item : translations.items
      }`,
    };
  };

  const renderFeed = async (feed: FeedData, locale: ReaderLocale) =>
    (await templates.run("partials/feed.html.vto", {
      feed: await toPageFeed(feed, locale),
      translations: getTranslations(locale),
    })).content;

  return {
    async fetch(request: Request): Promise<Response> {
      const providedCredentials = request.headers.get("authorization")
        ?.match(/^Basic\s+([A-Za-z0-9+/]+={0,2})$/i)?.[1];
      if (expectedCredentials && providedCredentials !== expectedCredentials) {
        return new Response("Unauthorized", {
          status: 401,
          headers: {
            "www-authenticate": 'Basic realm="Stewpot Reader", charset="UTF-8"',
            "cache-control": "no-store",
          },
        });
      }

      const url = new URL(request.url);

      if (url.pathname === "/fetch-all") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        try {
          await fetchAllFeeds(feeds, store);
          await store.saveFeeds(feeds);
          const locale = resolveReaderLocale(request);
          const fragment = await templates.run("partials/feeds.html.vto", {
            feeds: await Promise.all(
              feeds.map((feed) => toPageFeed(feed, locale)),
            ),
            translations: getTranslations(locale),
          });
          return new Response(fragment.content, { headers: htmlContentType });
        } catch (error) {
          console.error("failed to fetch all feeds", error);
          return new Response("Failed to fetch feeds", { status: 500 });
        }
      }

      const fetchFeedMatch = url.pathname.match(/^\/fetch\/([^/]+)$/);
      if (fetchFeedMatch) {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        let id: string;
        try {
          id = decodeURIComponent(fetchFeedMatch[1]);
        } catch {
          return new Response("Feed not found", { status: 404 });
        }
        const feed = feeds.find((entry) => entry.id === id);
        if (!feed) return new Response("Feed not found", { status: 404 });

        try {
          const status = await fetchFeed(feed, feeds, store);
          if (status === "failed") {
            return new Response("Failed to fetch feed", { status: 502 });
          }
          await store.saveFeeds(feeds);
          // fetchFeed replaces the feed entry, so look it up again.
          const updated = feeds.find((entry) => entry.id === id) ?? feed;
          return new Response(
            await renderFeed(updated, resolveReaderLocale(request)),
            {
              headers: htmlContentType,
            },
          );
        } catch (error) {
          console.error(`failed to fetch feed ${id}`, error);
          return new Response("Failed to fetch feed", { status: 500 });
        }
      }

      if (url.pathname === "/subscribe") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        const body = await request.json().catch(() => undefined) as
          | { url?: unknown; confirmedUrl?: unknown }
          | undefined;
        if (!body) {
          return jsonResponse(400, { error: "invalid JSON body" });
        }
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
            html: await renderFeed(feed, resolveReaderLocale(request)),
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

      if (url.pathname === "/export.opml") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "GET, HEAD" },
          });
        }

        return new Response(feedsToOpml(feeds), {
          headers: {
            "content-type": "text/x-opml; charset=utf-8",
            "content-disposition": 'attachment; filename="subscriptions.opml"',
            "cache-control": "no-store",
          },
        });
      }

      if (url.pathname === "/locale") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return new Response("Invalid form data", { status: 400 });
        }
        const locale = form.get("locale");
        if (locale !== "en" && locale !== "sv") {
          return new Response("Unsupported locale", { status: 400 });
        }
        const headers = new Headers({
          location: "/",
          "set-cookie": localeCookie(locale, url.protocol === "https:"),
        });
        return new Response(null, { status: 303, headers });
      }

      if (url.pathname === "/import") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        // Requiring an XML content type makes cross-site requests need a
        // CORS preflight, so other pages can't add subscriptions silently.
        const contentType = request.headers.get("content-type")
          ?.split(";")[0].trim().toLowerCase();
        if (!contentType || !opmlContentTypes.includes(contentType)) {
          return jsonResponse(415, {
            error: `expected one of: ${opmlContentTypes.join(", ")}`,
          });
        }

        const length = Number(request.headers.get("content-length"));
        if (length > maxImportBytes) {
          return jsonResponse(413, { error: "OPML file is too large" });
        }
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength > maxImportBytes) {
          return jsonResponse(413, { error: "OPML file is too large" });
        }
        const xml = new TextDecoder().decode(bytes);

        let result;
        try {
          result = await importOpml(xml, feeds, store);
        } catch {
          return jsonResponse(400, { error: "not a valid OPML file" });
        }

        const locale = resolveReaderLocale(request);
        const html = (await Promise.all(
          result.added.map((feed) => renderFeed(feed, locale)),
        )).join(
          "\n",
        );
        return jsonResponse(200, {
          added: result.added.length,
          skipped: result.skipped,
          html,
        });
      }

      if (request.headers.get("upgrade") === "websocket") {
        const ws = Deno.upgradeWebSocket(request);
        if (ws.response && ws.socket) {
          console.info("upgraded to websockets connection!");
          ws.socket.addEventListener(
            "open",
            () => console.log("client connected!"),
          );
          ws.socket.addEventListener("message", (event) => {
            if (event.data === "ping") {
              ws.socket.send("pong");
            }
          });
          return ws.response;
        }
      }

      if (url.pathname === "/rss-icon.svg") {
        return new Response(readerAssets.icon, {
          headers: { "content-type": readerAssetContentTypes.icon },
        });
      }

      if (url.pathname === "/styles.css") {
        return new Response(readerAssets.css, {
          headers: { "content-type": readerAssetContentTypes.css },
        });
      }

      if (url.pathname === "/reader.js") {
        return new Response(readerAssets.js, {
          headers: { "content-type": readerAssetContentTypes.js },
        });
      }

      if (url.pathname === "/locales/en.json") {
        return new Response(readerAssets.localeEn, {
          headers: { "content-type": readerAssetContentTypes.locale },
        });
      }

      if (url.pathname === "/locales/sv.json") {
        return new Response(readerAssets.localeSv, {
          headers: { "content-type": readerAssetContentTypes.locale },
        });
      }

      if (url.pathname === "/") {
        const locale = resolveReaderLocale(request);
        const translations = getTranslations(locale);
        const pageFeeds = await Promise.all(
          feeds.map((feed) => toPageFeed(feed, locale)),
        );
        const result = await templates.run("reader.html.vto", {
          title: `${denoConfig.name} - v${denoConfig.version}`,
          name: denoConfig.name,
          version: denoConfig.version,
          feeds: pageFeeds,
          locale,
          translations,
          isEnglish: locale === "en",
          isSwedish: locale === "sv",
        });
        const headers = new Headers(htmlContentType);
        headers.set("vary", "Accept-Language, Cookie");
        if (auth) headers.set("cache-control", "no-store");
        return new Response(result.content, {
          headers,
        });
      }

      return new Response("404 Not Found", {
        status: 404,
      });
    },
  } satisfies Deno.ServeDefaultExport;
}

export default app;
