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
const svgContentType = {
  "content-type": "image/svg+xml; charset=utf-8",
};
const cssContentType = {
  "content-type": "text/css; charset=utf-8",
};
const jsContentType = {
  "content-type": "text/javascript; charset=utf-8",
};
const jsonContentType = {
  "content-type": "application/json; charset=utf-8",
};

const opmlContentTypes = ["application/xml", "text/xml", "text/x-opml"];
const maxImportBytes = 1024 * 1024;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const fetchFile = async (filePath: string) => {
  const response = await fetch(
    new URL(filePath, import.meta.url),
    { cache: "no-cache" },
  );
  if (!response.ok) {
    throw new Error("response did not return a 200 OK status");
  }
  return await response.text();
};

export async function app(
  feeds: FeedData[],
  store: FsStorage | KvStorage,
  auth?: ReaderAuth,
): Promise<Deno.ServeDefaultExport> {
  const css = await fetchFile("../assets/styles.css");
  const js = await fetchFile("../assets/reader.js");
  const icon = await fetchFile("../assets/rss-icon.svg");
  const localeFiles = {
    en: await fetchFile("../assets/locales/en.json"),
    sv: await fetchFile("../assets/locales/sv.json"),
  };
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
        return new Response(icon, {
          headers: svgContentType,
        });
      }

      if (url.pathname === "/styles.css") {
        return new Response(css, {
          headers: cssContentType,
        });
      }

      if (url.pathname === "/reader.js") {
        return new Response(js, {
          headers: jsContentType,
        });
      }

      if (url.pathname === "/locales/en.json") {
        return new Response(localeFiles.en, { headers: jsonContentType });
      }

      if (url.pathname === "/locales/sv.json") {
        return new Response(localeFiles.sv, { headers: jsonContentType });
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
