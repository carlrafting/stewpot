import vento from "ventojs/mod.js";
import { MemoryLoader } from "ventojs/loaders/memory.js";
import icon from "./assets/rss-icon.svg" with { type: "text" };
import css from "./assets/styles.css" with { type: "text" };
import js from "./assets/reader.js" with { type: "text" };
import localeEn from "./assets/locales/en.json" with { type: "json" };
import localeSv from "./assets/locales/sv.json" with { type: "json" };
import readerTemplate from "./templates/reader.html.vto" with { type: "text" };
import feedTemplate from "./templates/partials/feed.html.vto" with {
  type: "text",
};
import feedsTemplate from "./templates/partials/feeds.html.vto" with {
  type: "text",
};
import fetchAllTemplate from "./templates/partials/fetch-all.html.vto" with {
  type: "text",
};
import fetchItemsTemplate from "./templates/partials/fetch-items.html.vto" with {
  type: "text",
};
import footerTemplate from "./templates/partials/footer.html.vto" with {
  type: "text",
};
import headerTemplate from "./templates/partials/header.html.vto" with {
  type: "text",
};
import importExportTemplate from "./templates/partials/import-export.html.vto" with {
  type: "text",
};
import subscribeTemplate from "./templates/partials/subscribeButton.html" with {
  type: "text",
};
import toggleDetailsTemplate from "./templates/partials/toggle-details.html.vto" with {
  type: "text",
};
import toggleThemeTemplate from "./templates/partials/toggle-theme.html.vto" with {
  type: "text",
};
import {
  getTranslations,
  localeCookie,
  type ReaderLocale,
  resolveReaderLocale,
} from "./i18n.ts";

/** Credentials for the reader's HTTP Basic authentication. */
export interface ReaderAuth {
  /** Basic authentication username. */
  username: string;
  /** Basic authentication password. */
  password: string;
}

/** Fields required to render a feed. Additional fields pass through to templates. */
export interface ReaderFeed {
  /** Feed identifier. */
  id: string;
  /** Feed URL. */
  url: string;
}

/** Storage operations used directly by the reader. */
export interface ReaderStorage<F extends ReaderFeed> {
  /** Load items for a feed. */
  loadItems(id: string): Promise<unknown[]>;
  /** Persist feed metadata. */
  saveFeeds(feeds: F[]): Promise<void>;
}

/** Result of attempting a subscription. */
export type ReaderSubscription<F extends ReaderFeed> =
  | { kind: "subscribed"; feed: F }
  | { kind: "cancelled" }
  | { kind: "confirmation"; url: string }
  | { kind: "error"; status: number; message: string };

/** Feed operations provided by the host application. */
export interface ReaderOperations<F extends ReaderFeed> {
  /** Fetch all feeds. */
  fetchAll(): Promise<void>;
  /** Fetch one feed. */
  fetchFeed(feed: F): Promise<"updated" | "not-modified" | "failed">;
  /** Subscribe to a URL, optionally confirming a discovered URL. */
  subscribe(
    input: unknown,
    confirmedUrl?: string,
  ): Promise<ReaderSubscription<F>>;
  /** Export subscriptions. */
  exportOpml(): string;
  /** Import subscriptions and return additions and skipped entries. */
  importOpml(xml: string): Promise<{ added: F[]; skipped: unknown[] }>;
}

/** Branding shown in the reader page. */
export interface ReaderBranding {
  /** Application name. */
  name: string;
  /** Application version. */
  version: string;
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

const opmlContentTypes = ["application/xml", "text/xml", "text/x-opml"];
const maxImportBytes = 1024 * 1024;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

/** Create the reader's HTTP handler using the host's data and operations. */
export function app<F extends ReaderFeed>(
  feeds: F[],
  store: ReaderStorage<F>,
  operations: ReaderOperations<F>,
  branding: ReaderBranding,
  auth?: ReaderAuth,
): Promise<Deno.ServeDefaultExport> {
  const readerAssets = {
    icon,
    css,
    js,
    localeEn: `${JSON.stringify(localeEn, null, 2)}\n`,
    localeSv: `${JSON.stringify(localeSv, null, 2)}\n`,
  };

  const templates = vento({
    includes: new MemoryLoader({
      "/reader.html.vto": readerTemplate,
      "/partials/feed.html.vto": feedTemplate,
      "/partials/feeds.html.vto": feedsTemplate,
      "/partials/fetch-all.html.vto": fetchAllTemplate,
      "/partials/fetch-items.html.vto": fetchItemsTemplate,
      "/partials/footer.html.vto": footerTemplate,
      "/partials/header.html.vto": headerTemplate,
      "/partials/import-export.html.vto": importExportTemplate,
      "/partials/subscribeButton.html": subscribeTemplate,
      "/partials/toggle-details.html.vto": toggleDetailsTemplate,
      "/partials/toggle-theme.html.vto": toggleThemeTemplate,
    }),
    autoescape: true,
  });
  let expectedCredentials: string | undefined;
  if (auth) {
    const bytes = new TextEncoder().encode(`${auth.username}:${auth.password}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    expectedCredentials = btoa(binary);
  }

  const toPageFeed = async (feed: F, locale: ReaderLocale) => {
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

  const renderFeed = async (feed: F, locale: ReaderLocale) =>
    (await templates.run("partials/feed.html.vto", {
      feed: await toPageFeed(feed, locale),
      translations: getTranslations(locale),
    })).content;

  const handler = {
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
          await operations.fetchAll();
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
          const status = await operations.fetchFeed(feed);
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
          const result = await operations.subscribe(body.url, confirmedUrl);
          if (result.kind === "confirmation") {
            return jsonResponse(200, {
              confirmationRequired: true,
              url: result.url,
            });
          }
          if (result.kind === "error") {
            return jsonResponse(result.status, { error: result.message });
          }
          if (result.kind === "cancelled") {
            return jsonResponse(400, { error: "subscription cancelled" });
          }
          return jsonResponse(201, {
            feed: result.feed,
            html: await renderFeed(result.feed, resolveReaderLocale(request)),
          });
        } catch (error) {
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

        return new Response(operations.exportOpml(), {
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
          result = await operations.importOpml(xml);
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
          title: `${branding.name} - v${branding.version}`,
          name: branding.name,
          version: branding.version,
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
  return Promise.resolve(handler);
}

export default app;
