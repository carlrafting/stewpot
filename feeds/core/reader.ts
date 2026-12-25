import vento from "ventojs/mod.js";
import { UrlLoader } from "ventojs/loaders/url.js";
import type { FsStorage, KvStorage } from "./storage.ts";
import type { FeedItem } from "./main.ts";
import denoConfig from "../deno.json" with { type: "json" };
import {
  ConfirmationRequiredError,
  type FeedData,
  fetchFeed,
  subscribeToFeed,
  SubscriptionError,
} from "./main.ts";
import {
  clearLocaleCookie,
  countLabel,
  getTranslations,
  isReaderLocale,
  localeCookie,
  type ReaderLocale,
  resolveReaderLocale,
} from "./i18n.ts";
import {
  browserTimeZoneCookie,
  clearReaderTimeZoneCookie,
  hasReaderTimeZoneOverride,
  isReaderTimeZone,
  readerTimeZoneCookie,
  resolveReaderTimeZone,
} from "./timezone.ts";
import { feedsToOpml, importOpml } from "./opml.ts";
import { type ReaderUpgrader, UpgradeError } from "./upgrade.ts";
import {
  type FetchState,
  groupByDay,
  itemKey,
  type ItemView,
  parseDate,
  parseItemKey,
  sortNewestFirst,
  type SourceView,
  swatches,
  timeAgo,
  toItemView,
  toSourceView,
} from "./view.ts";
import { TextCache } from "./text-cache.ts";

export interface ReaderAuth {
  username: string;
  password: string;
}

/** Facts about the running reader, shown read-only on the settings page. */
export interface ReaderInfo {
  /** where the reader listens, e.g. `127.0.0.1:8000` */
  address?: string;
  /** whether the reader only listens on a loopback address */
  loopback?: boolean;
  /** whether HTTP Basic authentication is required */
  auth?: boolean;
  /**
   * set when the reader runs from a local checkout instead of an installed
   * package: where it runs from, for display
   */
  development?: { from: string };
  /** storage type, `fs` or `kv` */
  storage?: string;
  /** folder the feeds and items are stored in */
  root?: string;
}

/** The river shows at most this many items; a source view shows them all. */
const riverLimit = 300;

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
const localeContentType = {
  "content-type": "application/json; charset=utf-8",
};

// Feed content is shown in a sandboxed iframe; this keeps anything that slips
// through from running scripts or posting forms in the reader's own page.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src * data:",
  "media-src *",
  "frame-src 'self'",
  "form-action 'self'",
  // The reading pane's document sets a base URL so relative links in feed
  // content point at the feed's site; it inherits this policy.
  "base-uri 'self' https: http:",
  "object-src 'none'",
].join("; ");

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
  info: ReaderInfo = {},
  upgrader?: ReaderUpgrader,
): Promise<Deno.ServeDefaultExport> {
  const css = await fetchFile("../assets/styles.css");
  const articleCss = await fetchFile("../assets/article.css");
  const articleCssDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(articleCss),
  );
  const articleCssHash = btoa(
    String.fromCharCode(...new Uint8Array(articleCssDigest)),
  );
  const articleContentSecurityPolicy = [
    "default-src 'none'",
    "script-src 'none'",
    `style-src 'sha256-${articleCssHash}'`,
    "img-src * data:",
    "media-src *",
    "font-src *",
    "base-uri 'self' https: http:",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
  const js = await fetchFile("../assets/reader.js");
  const themeJs = await fetchFile("../assets/theme.js");
  const icon = await fetchFile("../assets/rss-icon.svg");
  const mark = await fetchFile("../assets/stewpot-mark.svg");
  const localeMessages: Record<ReaderLocale, string> = {
    en: await fetchFile("../assets/locales/en.json"),
    sv: await fetchFile("../assets/locales/sv.json"),
    de: await fetchFile("../assets/locales/de.json"),
    fr: await fetchFile("../assets/locales/fr.json"),
    es: await fetchFile("../assets/locales/es.json"),
    zh: await fetchFile("../assets/locales/zh.json"),
    ru: await fetchFile("../assets/locales/ru.json"),
    uk: await fetchFile("../assets/locales/uk.json"),
    fi: await fetchFile("../assets/locales/fi.json"),
    ja: await fetchFile("../assets/locales/ja.json"),
    ar: await fetchFile("../assets/locales/ar.json"),
    fa: await fetchFile("../assets/locales/fa.json"),
    hi: await fetchFile("../assets/locales/hi.json"),
    nl: await fetchFile("../assets/locales/nl.json"),
    pt: await fetchFile("../assets/locales/pt.json"),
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

  // Outcome of each feed's last fetch while this reader runs. Fetch failures
  // aren't stored, so a restart forgets them.
  const fetchStates = new Map<string, FetchState>();

  const runFetch = async (feed: FeedData) => {
    const status = await fetchFeed(feed, feeds, store);
    fetchStates.set(feed.id, { status, at: new Date() });
    return status;
  };

  interface Snapshot {
    sources: SourceView[];
    items: Map<string, { item: FeedItem; feed: FeedData; view: ItemView }>;
    views: ItemView[];
  }

  // Plain text of each item, kept between requests: turning feed HTML into
  // text is the slow part of a snapshot. Items are still loaded on every
  // request, since another process (`feeds fetch`) can write them. Each
  // feed snapshot keeps only the items it saw, so removed items drop out.
  const texts = new TextCache();

  const snapshot = async (
    now = new Date(),
    only?: FeedData[],
    locale: ReaderLocale = "en",
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
  ): Promise<Snapshot> => {
    const ids = only && new Set(only.map((feed) => feed.id));
    const selected = feeds
      .map((feed, index) => ({ feed, index }))
      .filter(({ feed }) => !ids || ids.has(feed.id));
    if (!ids) texts.retainFeeds(new Set(feeds.map((feed) => feed.id)));
    const selectedFeeds = selected.map(({ feed, index }) => ({
      feed,
      index,
      cache: texts.begin(feed.id),
    }));
    const items: Snapshot["items"] = new Map();
    const sources: SourceView[] = [];
    const views: ItemView[] = [];
    for (const { feed, index, cache } of selectedFeeds) {
      const swatch = swatches[index % swatches.length];
      const feedViews: ItemView[] = [];
      for (const item of await store.loadItems(feed.id)) {
        // Items keep the feed they were loaded for, even if stored without it.
        const key = itemKey({ feed: feed.id, id: item.id });
        const view = toItemView(
          item,
          feed,
          swatch,
          now,
          cache.text(item),
          locale,
          timeZone,
        );
        view.key = key;
        items.set(key, { item, feed, view });
        feedViews.push(view);
      }
      views.push(...feedViews);
      sources.push(
        toSourceView(
          feed,
          index,
          feedViews,
          fetchStates.get(feed.id),
          now,
          locale,
          timeZone,
        ),
      );
      cache.commit();
    }
    return { sources, items, views };
  };

  const common = (
    data: Snapshot,
    now = new Date(),
    locale: ReaderLocale = "en",
  ) => {
    const fetched = feeds
      .map((feed) => parseDate(feed.fetch_timestamp)?.getTime() ?? 0)
      .reduce((a, b) => Math.max(a, b), 0);
    return {
      name: denoConfig.name,
      version: denoConfig.version,
      sources: data.sources,
      itemTotal: data.views.length,
      lastFetchedAgo: fetched
        ? timeAgo(new Date(fetched), now, locale)
        : undefined,
      info,
    };
  };

  /** Source cards for the given feeds, or for all of them, in feed order. */
  const renderCards = async (
    only?: FeedData[],
    locale: ReaderLocale = "en",
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) => {
    const { sources } = await snapshot(new Date(), only, locale, timeZone);
    const ids = only && new Set(only.map((feed) => feed.id));
    return (await templates.run("partials/source-cards.html.vto", {
      sources: ids ? sources.filter((source) => ids.has(source.id)) : sources,
      translations: getTranslations(locale),
      locale,
      countLabel: (kind: "feed" | "item" | "source", count: number) =>
        countLabel(locale, kind, count),
    })).content;
  };

  /** Data for the river page and its reading pane. */
  const riverData = async (
    url: URL,
    locale: ReaderLocale,
    timeZone: string,
  ) => {
    const now = new Date();
    const data = await snapshot(now, undefined, locale, timeZone);
    const sourceId = url.searchParams.get("source");
    const current = sourceId
      ? data.sources.find((source) => source.id === sourceId)
      : undefined;
    const all = sortNewestFirst(
      current
        ? data.views.filter((view) => view.feedId === current.id)
        : data.views,
    );
    const shown = current ? all : all.slice(0, riverLimit);
    const query = (key?: string) => {
      const params = new URLSearchParams();
      if (current) params.set("source", current.id);
      if (key) params.set("item", key);
      const search = params.toString();
      return search ? `/?${search}` : "/";
    };

    const selected = parseItemKey(url.searchParams.get("item"));
    const key = selected ? itemKey(selected) : undefined;
    const entry = key ? data.items.get(key) : undefined;
    let open;
    if (entry) {
      const index = shown.findIndex((view) => view.key === key);
      open = {
        view: entry.view,
        item: entry.item,
        articleHref: `/article?item=${encodeURIComponent(entry.view.key)}`,
        position: index >= 0 ? `${index + 1} of ${shown.length}` : undefined,
        prev: index > 0 ? query(shown[index - 1].key) : undefined,
        next: index >= 0 && index < shown.length - 1
          ? query(shown[index + 1].key)
          : undefined,
      };
    }
    return {
      ...common(data, now, locale),
      current,
      groups: groupByDay(shown, now, locale, timeZone),
      shown: shown.length,
      truncated: shown.length < all.length,
      selected: entry ? key : undefined,
      open,
      backHref: query(),
      itemHref: (item: ItemView) => query(item.key),
      notFound: Boolean(sourceId && !current),
    };
  };

  const page = async (
    template: string,
    data: Record<string, unknown>,
    request: Request,
    status = 200,
  ) => {
    const locale = resolveReaderLocale(request);
    const translations = getTranslations(locale);
    const result = await templates.run(template, {
      title: `${denoConfig.name} - v${denoConfig.version}`,
      ...data,
      locale,
      translations,
      countLabel: (kind: "feed" | "item" | "source", count: number) =>
        countLabel(locale, kind, count),
    });
    const headers = new Headers(htmlContentType);
    headers.set("content-security-policy", contentSecurityPolicy);
    headers.set("vary", "Accept-Language, Cookie");
    if (auth) headers.set("cache-control", "no-store");
    return new Response(result.content, { status, headers });
  };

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
          for (const feed of [...feeds]) await runFetch(feed);
          await store.saveFeeds(feeds);
          return new Response(
            await renderCards(
              undefined,
              resolveReaderLocale(request),
              resolveReaderTimeZone(request),
            ),
            {
              headers: htmlContentType,
            },
          );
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
          const status = await runFetch(feed);
          if (status === "failed") {
            return new Response("Failed to fetch feed", { status: 502 });
          }
          await store.saveFeeds(feeds);
          // fetchFeed replaces the feed entry, so look it up again.
          const updated = feeds.find((entry) => entry.id === id) ?? feed;
          return new Response(
            await renderCards(
              [updated],
              resolveReaderLocale(request),
              resolveReaderTimeZone(request),
            ),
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
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        const body = await request.json().catch(() => undefined) as
          | { id?: unknown }
          | undefined;
        if (!body) {
          return jsonResponse(400, { error: "invalid JSON body" });
        }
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

        const form = await request.formData().catch(() => undefined);
        const locale = form?.get("locale");
        if (!isReaderLocale(locale)) {
          return new Response("Unsupported locale", { status: 400 });
        }
        const headers = new Headers({
          location: "/",
          "set-cookie": localeCookie(locale, url.protocol === "https:"),
        });
        return new Response(null, { status: 303, headers });
      }

      if (url.pathname === "/locale/reset") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }

        return new Response(null, {
          status: 303,
          headers: {
            location: "/",
            "set-cookie": clearLocaleCookie(url.protocol === "https:"),
          },
        });
      }

      if (url.pathname === "/timezone/browser") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }
        const body = await request.json().catch(() => undefined);
        const timeZone = body && typeof body === "object" &&
            "timeZone" in body
          ? body.timeZone
          : undefined;
        if (!isReaderTimeZone(timeZone)) {
          return jsonResponse(400, { error: "Unsupported timezone" });
        }
        if (hasReaderTimeZoneOverride(request)) {
          return jsonResponse(200, { reload: false });
        }
        const reload = resolveReaderTimeZone(request) !== timeZone;
        const headers = new Headers({
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          vary: "Cookie",
          "set-cookie": browserTimeZoneCookie(
            timeZone,
            url.protocol === "https:",
          ),
        });
        return new Response(JSON.stringify({ reload }), { headers });
      }

      if (url.pathname === "/timezone") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }
        const form = await request.formData().catch(() => undefined);
        const timeZone = form?.get("timezone");
        if (!isReaderTimeZone(timeZone)) {
          return new Response("Unsupported timezone", { status: 400 });
        }
        return new Response(null, {
          status: 303,
          headers: {
            location: "/settings",
            "set-cookie": readerTimeZoneCookie(
              timeZone,
              url.protocol === "https:",
            ),
          },
        });
      }

      if (url.pathname === "/timezone/reset") {
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
        }
        return new Response(null, {
          status: 303,
          headers: {
            location: "/settings",
            "set-cookie": clearReaderTimeZoneCookie(
              url.protocol === "https:",
            ),
          },
        });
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

        // One snapshot for all the new cards: an import can add hundreds.
        const html = result.added.length
          ? await renderCards(
            result.added,
            resolveReaderLocale(request),
            resolveReaderTimeZone(request),
          )
          : "";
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

      if (url.pathname === "/stewpot-mark.svg") {
        return new Response(mark, {
          headers: svgContentType,
        });
      }

      if (url.pathname === "/styles.css") {
        return new Response(css, {
          headers: cssContentType,
        });
      }

      if (url.pathname === "/article.css") {
        return new Response(articleCss, {
          headers: cssContentType,
        });
      }

      if (url.pathname === "/reader.js") {
        return new Response(js, {
          headers: jsContentType,
        });
      }

      if (url.pathname === "/theme.js") {
        return new Response(themeJs, {
          headers: jsContentType,
        });
      }

      if (
        url.pathname.startsWith("/locales/") && url.pathname.endsWith(".json")
      ) {
        const locale = url.pathname.slice("/locales/".length, -".json".length);
        if (isReaderLocale(locale)) {
          return new Response(localeMessages[locale], {
            headers: localeContentType,
          });
        }
      }

      const isRead = request.method === "GET" || request.method === "HEAD";

      if (url.pathname === "/article" && isRead) {
        const locale = resolveReaderLocale(request);
        const data = await riverData(
          url,
          locale,
          resolveReaderTimeZone(request),
        );
        if (!data.open) return new Response("Not Found", { status: 404 });

        const { item, view } = data.open;
        const translations = getTranslations(locale);
        const meta = [
          view.longDate,
          view.minutes
            ? translations.minutes_read.replace(
              "{minutes}",
              String(view.minutes),
            )
            : "",
        ].filter(Boolean).join(" · ");
        const base = item.url && /^https?:/i.test(item.url)
          ? item.url
          : undefined;
        const result = await templates.run("article.html.vto", {
          base,
          title: view.title,
          meta,
          locale,
        });
        const marker = "<!-- stewpot-article-content -->";
        const styleMarker = "/* stewpot-article-css */";
        if (
          !result.content.includes(marker) ||
          !result.content.includes(styleMarker)
        ) {
          throw new Error("article template is missing a content marker");
        }
        const html = result.content
          .replace(styleMarker, articleCss)
          .replace(marker, () => {
            const content = item.content ?? item.summary ?? "";
            if (item.content_format !== "text") return content;
            return content
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;")
              .replaceAll('"', "&quot;")
              .replaceAll("'", "&#39;")
              .replace(/\r?\n/g, "<br>");
          });
        const headers = new Headers(htmlContentType);
        headers.set("content-security-policy", articleContentSecurityPolicy);
        headers.set("referrer-policy", "no-referrer");
        headers.set("vary", "Accept-Language, Cookie");
        if (auth) headers.set("cache-control", "no-store");
        return new Response(html, { headers });
      }

      if (url.pathname === "/" && isRead) {
        const locale = resolveReaderLocale(request);
        const data = await riverData(
          url,
          locale,
          resolveReaderTimeZone(request),
        );
        const translations = getTranslations(locale);
        return await page(
          "reader.html.vto",
          {
            ...data,
            sourceEmptyTitle: data.current
              ? translations.source_empty_title.replace(
                "{host}",
                data.current.hostname,
              )
              : undefined,
            page: "river",
            bodyClass: [
              data.sources.length ? "with-pane" : "",
              data.open ? "has-open" : "",
            ].filter(Boolean).join(" "),
          },
          request,
          data.notFound ? 404 : 200,
        );
      }

      if (url.pathname === "/pane" && isRead) {
        const locale = resolveReaderLocale(request);
        const data = await riverData(
          url,
          locale,
          resolveReaderTimeZone(request),
        );
        const result = await templates.run("partials/pane.html.vto", {
          ...data,
          locale,
          translations: getTranslations(locale),
        });
        return new Response(result.content, {
          status: data.open ? 200 : 404,
          headers: {
            ...htmlContentType,
            vary: "Accept-Language, Cookie",
          },
        });
      }

      if (url.pathname === "/sources" && isRead) {
        const locale = resolveReaderLocale(request);
        const timeZone = resolveReaderTimeZone(request);
        const now = new Date();
        const data = await snapshot(now, undefined, locale, timeZone);
        return await page("sources.html.vto", {
          ...common(data, now, locale),
          page: "sources",
          failing: data.sources.filter((source) => source.state === "failed")
            .length,
        }, request);
      }

      if (url.pathname === "/settings" && isRead) {
        const locale = resolveReaderLocale(request);
        const timeZone = resolveReaderTimeZone(request);
        const now = new Date();
        return await page("settings.html.vto", {
          ...common(
            await snapshot(now, undefined, locale, timeZone),
            now,
            locale,
          ),
          page: "settings",
          timeZone,
          timeZones: [
            ...new Set([
              ...Intl.supportedValuesOf("timeZone"),
              "UTC",
              timeZone,
            ]),
          ].sort(),
          upgrade: upgrader?.status(),
        }, request);
      }

      if (url.pathname === "/upgrade") {
        if (!upgrader) return jsonResponse(404, { error: "not available" });
        if (isRead) {
          const status = await upgrader.check(
            url.searchParams.get("check") === "1",
          );
          return jsonResponse(200, status);
        }
        if (request.method !== "POST") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: { allow: "GET, HEAD, POST" },
          });
        }
        // A JSON content type makes cross-site requests need a CORS
        // preflight, so other pages can't start an upgrade.
        const contentType = request.headers.get("content-type")
          ?.split(";")[0].trim().toLowerCase();
        if (contentType !== "application/json") {
          return jsonResponse(415, { error: "expected application/json" });
        }
        try {
          return jsonResponse(200, await upgrader.install());
        } catch (error) {
          if (error instanceof UpgradeError) {
            return jsonResponse(error.status, {
              ...upgrader.status(),
              error: error.message,
            });
          }
          console.error("failed to upgrade", error);
          return jsonResponse(500, {
            ...upgrader.status(),
            error: "upgrade failed",
          });
        }
      }

      return new Response("404 Not Found", {
        status: 404,
      });
    },
  } satisfies Deno.ServeDefaultExport;
}

export default app;
