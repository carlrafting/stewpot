import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { designCssUrl, tokensCssUrl } from "@stewpot/design";
import { join } from "@std/path/join";
import { spy, stub } from "@std/testing/mock";
import { FsStorage } from "./storage.ts";
import type { FeedData } from "./main.ts";
import app from "./reader.ts";
import { handleFeedAction } from "./reader/actions.ts";
import denoConfig from "../deno.json" with { type: "json" };

const rssFixture = await Deno.readTextFile(
  new URL("../fixtures/rss.xml", import.meta.url),
);

// Vento loads templates with fetch(); only intercept feed requests.
const stubFeedFetch = (respond: (url: string) => Response) => {
  const realFetch = globalThis.fetch;
  return stub(
    globalThis,
    "fetch",
    (input: string | URL | Request, init?: RequestInit) => {
      const href = String(input instanceof Request ? input.url : input);
      if (!href.startsWith("https://example.com/")) {
        return realFetch(input, init);
      }
      return Promise.resolve(respond(href));
    },
  );
};

const handlerInfo: Deno.ServeHandlerInfo = {
  remoteAddr: {
    transport: "tcp",
    hostname: "127.0.0.1",
    port: 80,
  },
  completed: Promise.resolve(),
};

Deno.test("reader renders feeds and escapes feed content", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feed: FeedData = {
      id: "feed-1",
      url: "https://example.com/rss.xml",
      format: "rss",
    };
    const items = [{
      id: "item-1",
      feed: feed.id,
      title: "<script>unsafe</script>",
      url: "https://example.com/article",
      published: "2026-01-15T12:00:00.000Z",
      content: null,
    }];
    const itemsDirectory = join(directory, "items");
    await Deno.mkdir(itemsDirectory);
    await Deno.writeTextFile(
      join(itemsDirectory, `${feed.id}.json`),
      JSON.stringify(items),
    );

    const handler = await app(
      [feed],
      new FsStorage(join(directory, "feeds.json")),
    );
    const response = await handler.fetch(
      new Request("http://localhost/"),
      handlerInfo,
    );
    const html = await response.text();

    assertEquals(response.status, 200);
    assertEquals(
      response.headers.get("content-type"),
      "text/html; charset=utf-8",
    );
    assertStringIncludes(
      html,
      `<title>${denoConfig.name} - v${denoConfig.version}</title>`,
    );
    assertStringIncludes(html, '<span class="name">example.com</span>');
    assertStringIncludes(html, 'href="/styles.css"');
    assertStringIncludes(html, 'src="/reader.js"');
    assertStringIncludes(html, 'src="/theme.js"');
    assertStringIncludes(html, '<svg class="logo"');
    assertStringIncludes(html, 'stroke="currentColor"');
    assertStringIncludes(html, 'name="fetch-all"');
    assertStringIncludes(html, 'data-source="feed-1"');
    assertStringIncludes(html, "/?item=feed-1%2Fitem-1");
    assertStringIncludes(html, "&lt;script&gt;unsafe&lt;/script&gt;");
    assertEquals(html.includes("<script>unsafe</script>"), false);
    assertStringIncludes(
      response.headers.get("content-security-policy") ?? "",
      "script-src 'self'",
    );

    const article = await handler.fetch(
      new Request(
        "http://localhost/article?item=feed-1%2Fitem-1",
        { headers: { "accept-language": "fr" } },
      ),
      handlerInfo,
    );
    const articleHtml = await article.text();
    assertStringIncludes(articleHtml, '<html lang="fr" dir="ltr">');
    assertStringIncludes(article.headers.get("vary") ?? "", "Cookie");
    const portugueseArticle = await handler.fetch(
      new Request(
        "http://localhost/article?item=feed-1%2Fitem-1",
        { headers: { "accept-language": "pt-BR" } },
      ),
      handlerInfo,
    );
    assertStringIncludes(
      await portugueseArticle.text(),
      '<html lang="pt-BR" dir="ltr">',
    );
    const articleDate = new Date("2026-01-15T12:00:00.000Z");
    const dateOptions: Intl.DateTimeFormatOptions = {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    };
    if (articleDate.getFullYear() !== new Date().getFullYear()) {
      dateOptions.year = "numeric";
    }
    assertStringIncludes(
      articleHtml,
      new Intl.DateTimeFormat("fr", dateOptions).format(articleDate),
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader localizes the redesigned interface", async () => {
  const handler = await app([], new FsStorage("unused"));
  const swedish = await handler.fetch(
    new Request("http://localhost/", {
      headers: { "accept-language": "sv-SE, en;q=0.8" },
    }),
    handlerInfo,
  );
  const html = await swedish.text();

  assertStringIncludes(html, '<html lang="sv"');
  assertStringIncludes(html, "Allt");
  assertStringIncludes(html, "Källor");
  assertStringIncludes(html, "Inställningar");
  assertStringIncludes(
    html,
    '<h2 id="subscribe-dialog-title">Prenumerera</h2>',
  );
  assertStringIncludes(swedish.headers.get("vary") ?? "", "Cookie");

  const messages = await handler.fetch(
    new Request("http://localhost/locales/sv.json"),
    handlerInfo,
  );
  assertEquals(messages.status, 200);
  assertEquals(
    (await messages.json()).feed_sources,
    "Flödeskällor",
  );

  for (
    const [locale, expected] of [
      ["de", "Feed-Quellen"],
      ["fr", "Sources de flux"],
      ["es", "Fuentes de feeds"],
      ["zh", "订阅源"],
      ["ru", "Источники лент"],
      ["uk", "Джерела стрічок"],
      ["fi", "Syötteiden lähteet"],
      ["ja", "フィードのソース"],
      ["ar", "مصادر الخلاصات"],
      ["fa", "منابع خوراک"],
      ["hi", "फ़ीड स्रोत"],
      ["nl", "Feedbronnen"],
      ["pt", "Fontes de feeds"],
    ] as const
  ) {
    const localized = await handler.fetch(
      new Request(`http://localhost/locales/${locale}.json`),
      handlerInfo,
    );
    assertEquals(localized.status, 200);
    assertEquals((await localized.json()).feed_sources, expected);
  }

  const german = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { "accept-language": "de-DE,de;q=0.9,en;q=0.8" },
    }),
    handlerInfo,
  );
  const germanHtml = await german.text();
  assertStringIncludes(germanHtml, '<html lang="de"');
  assertStringIncludes(germanHtml, "Einstellungen");
  assertStringIncludes(germanHtml, 'value="de" selected');
  assertStringIncludes(germanHtml, "Hinzufügen");
  assertStringIncludes(germanHtml, 'placeholder="Feed-URL einfügen…');
  assertStringIncludes(germanHtml, "Seitenleiste ausblenden");

  const dutch = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { "accept-language": "nl-NL,nl;q=0.9,en;q=0.8" },
    }),
    handlerInfo,
  );
  const dutchHtml = await dutch.text();
  assertStringIncludes(dutchHtml, '<html lang="nl" dir="ltr"');
  assertStringIncludes(dutchHtml, "Instellingen");
  assertStringIncludes(dutchHtml, 'value="nl" selected>Nederlands');

  const portuguese = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" },
    }),
    handlerInfo,
  );
  const portugueseHtml = await portuguese.text();
  assertStringIncludes(portugueseHtml, '<html lang="pt-BR" dir="ltr"');
  assertStringIncludes(portugueseHtml, "Configurações");
  assertStringIncludes(
    portugueseHtml,
    'value="pt" selected>Português (Brasil)',
  );

  const ukrainian = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { "accept-language": "uk-UA,uk;q=0.9,en;q=0.8" },
    }),
    handlerInfo,
  );
  const ukrainianHtml = await ukrainian.text();
  assertStringIncludes(ukrainianHtml, '<html lang="uk" dir="ltr"');
  assertStringIncludes(ukrainianHtml, "Налаштування");
  assertStringIncludes(ukrainianHtml, 'value="uk" selected>Українська');

  const germanFirstRun = await handler.fetch(
    new Request("http://localhost/", {
      headers: { "accept-language": "de" },
    }),
    handlerInfo,
  );
  assertStringIncludes(await germanFirstRun.text(), "Abonnieren");

  const germanSources = await handler.fetch(
    new Request("http://localhost/sources", {
      headers: { "accept-language": "de" },
    }),
    handlerInfo,
  );
  assertStringIncludes(await germanSources.text(), "0 Feeds · 0 Einträge");

  const germanPane = await handler.fetch(
    new Request("http://localhost/pane", {
      headers: { "accept-language": "de" },
    }),
    handlerInfo,
  );
  const germanPaneHtml = await germanPane.text();
  assertStringIncludes(germanPaneHtml, "Nichts geöffnet");
  assertStringIncludes(
    germanPaneHtml,
    "Wähle einen Eintrag aus, um ihn hier zu lesen.",
  );
  assertStringIncludes(germanPaneHtml, "Lesebereich ausblenden");
  assertStringIncludes(germanPaneHtml, "Seitenleiste ausblenden");
  assertStringIncludes(germanPaneHtml, "navigieren");

  for (
    const locale of ["zh", "ru", "uk", "fi", "ja", "ar", "fa", "hi", "nl", "pt"]
  ) {
    const selection = await handler.fetch(
      new Request("https://localhost/locale", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `locale=${locale}`,
      }),
      handlerInfo,
    );
    assertEquals(selection.status, 303);
    assertStringIncludes(
      selection.headers.get("set-cookie") ?? "",
      `feeds-locale=${locale}`,
    );
    const settings = await handler.fetch(
      new Request("http://localhost/settings", {
        headers: { cookie: `feeds-locale=${locale}` },
      }),
      handlerInfo,
    );
    const settingsHtml = await settings.text();
    assertStringIncludes(settingsHtml, `value="${locale}" selected`);
    assertStringIncludes(settingsHtml, "Reset language");
    const direction = locale === "ar" || locale === "fa" ? "rtl" : "ltr";
    const language = locale === "zh"
      ? "zh-Hans"
      : locale === "pt"
      ? "pt-BR"
      : locale;
    assertStringIncludes(
      settingsHtml,
      `<html lang="${language}" dir="${direction}"`,
    );
  }

  const selectLocale = await handler.fetch(
    new Request("https://localhost/locale", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "locale=fr",
    }),
    handlerInfo,
  );
  assertEquals(selectLocale.status, 303);
  assertEquals(selectLocale.headers.get("location"), "/");
  assertStringIncludes(
    selectLocale.headers.get("set-cookie") ?? "",
    "feeds-locale=fr",
  );
  assertStringIncludes(selectLocale.headers.get("set-cookie") ?? "", "Secure");

  const resetLocale = await handler.fetch(
    new Request("https://localhost/locale/reset", { method: "POST" }),
    handlerInfo,
  );
  assertEquals(resetLocale.status, 303);
  assertEquals(resetLocale.headers.get("location"), "/");
  assertEquals(
    resetLocale.headers.get("set-cookie"),
    "feeds-locale=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly; Secure",
  );
  const resetPage = await handler.fetch(
    new Request("http://localhost/", {
      headers: { "accept-language": "de-DE,de;q=0.9,en;q=0.8" },
    }),
    handlerInfo,
  );
  assertStringIncludes(await resetPage.text(), '<html lang="de"');

  const persisted = await handler.fetch(
    new Request("http://localhost/", {
      headers: {
        cookie: "feeds-locale=fr",
        "accept-language": "en",
      },
    }),
    handlerInfo,
  );
  assertStringIncludes(await persisted.text(), '<html lang="fr"');

  const unsupported = await handler.fetch(
    new Request("http://localhost/locale", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "locale=it",
    }),
    handlerInfo,
  );
  assertEquals(unsupported.status, 400);
});

Deno.test("reader requires HTTP Basic authentication when configured", async () => {
  const handler = await app([], new FsStorage("unused"), {
    username: "reader",
    password: "pāssword",
  });
  const unauthorized = await handler.fetch(
    new Request("http://localhost/"),
    handlerInfo,
  );
  const authorized = await handler.fetch(
    new Request("http://localhost/", {
      headers: {
        authorization: `bAsIc ${
          btoa(
            Array.from(
              new TextEncoder().encode("reader:pāssword"),
              (byte) => String.fromCharCode(byte),
            ).join(""),
          )
        }`,
      },
    }),
    handlerInfo,
  );
  const credentials = await authorized.text();
  const wrongPassword = await handler.fetch(
    new Request("http://localhost/", {
      headers: { authorization: `Basic ${btoa("reader:wrong")}` },
    }),
    handlerInfo,
  );

  assertEquals(unauthorized.status, 401);
  assertEquals(
    unauthorized.headers.get("www-authenticate"),
    'Basic realm="Stewpot Reader", charset="UTF-8"',
  );
  assertEquals(authorized.status, 200);
  assertEquals(authorized.headers.get("cache-control"), "no-store");
  assertStringIncludes(credentials, "<title>");
  assertEquals(wrongPassword.status, 401);
});

Deno.test("reader serves its icon and returns 404 for unknown paths", async () => {
  const handler = await app([], new FsStorage("unused"));
  const iconResponse = await handler.fetch(
    new Request("http://localhost/rss-icon.svg"),
    handlerInfo,
  );
  const cssResponse = await handler.fetch(
    new Request("http://localhost/styles.css"),
    handlerInfo,
  );
  const jsResponse = await handler.fetch(
    new Request("http://localhost/reader.js"),
    handlerInfo,
  );
  const missingResponse = await handler.fetch(
    new Request("http://localhost/missing"),
    handlerInfo,
  );

  assertEquals(iconResponse.status, 200);
  assertEquals(
    iconResponse.headers.get("content-type"),
    "image/svg+xml; charset=utf-8",
  );
  assertStringIncludes(await iconResponse.text(), "<svg");
  assertEquals(cssResponse.status, 200);
  assertEquals(
    cssResponse.headers.get("content-type"),
    "text/css; charset=utf-8",
  );
  const css = await cssResponse.text();
  assertStringIncludes(
    css,
    "@layer reset, tokens, base, layout, components, states;",
  );
  assertStringIncludes(css, "--ink: light-dark(#1d2127, #f2efe9)");
  assertStringIncludes(css, ".sidebar {");
  assertEquals(jsResponse.status, 200);
  assertEquals(
    jsResponse.headers.get("content-type"),
    "text/javascript; charset=utf-8",
  );
  assertEquals(
    await jsResponse.text(),
    await Deno.readTextFile(
      new URL("../../reader/assets/reader.js", import.meta.url),
    ),
  );
  assertEquals(missingResponse.status, 404);
  assertEquals(await missingResponse.text(), "404 Not Found");
});

Deno.test("reader reports a failed shared asset fetch", async () => {
  const originalFetch = globalThis.fetch;
  for (const asset of [designCssUrl, tokensCssUrl]) {
    const fetchStub = stub(globalThis, "fetch", (input, init) => {
      if (String(input) === asset.href) {
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return originalFetch(input, init);
    });
    try {
      await assertRejects(
        () => app([], new FsStorage("unused")),
        Error,
        `${asset.pathname}: 503`,
      );
    } finally {
      fetchStub.restore();
    }
  }
});

Deno.test("reader renders feeds without cached item files", async () => {
  const feed: FeedData = {
    id: "feed-without-items",
    url: "https://example.com/rss.xml",
    format: "rss",
  };
  const directory = await Deno.makeTempDir();
  try {
    const handler = await app(
      [feed],
      new FsStorage(join(directory, "feeds.json")),
    );
    const response = await handler.fetch(
      new Request("http://localhost/"),
      handlerInfo,
    );

    const html = await response.text();
    assertEquals(response.status, 200);
    assertStringIncludes(html, '<span class="name">example.com</span>');
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader fetch-all route persists feed metadata and items", async () => {
  const feed: FeedData = {
    id: "feed-to-fetch",
    url: "https://example.com/rss.xml",
    format: "unknown",
  };
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    await store.saveFeeds([feed]);
    const handler = await app([feed], store);
    using _ = stubFeedFetch(() =>
      new Response(rssFixture, {
        headers: {
          "content-type": "application/rss+xml",
          etag: '"updated"',
        },
      })
    );

    const response = await handler.fetch(
      new Request("http://localhost/fetch-all", { method: "POST" }),
      handlerInfo,
    );

    assertEquals(response.status, 200);
    assertStringIncludes(await response.text(), 'data-feed-id="feed-to-fetch"');
    assertEquals((await store.loadItems(feed.id)).length > 0, true);
    const savedFeeds = await store.loadFeeds();
    assertEquals(savedFeeds[0].format, "rss");
    assertEquals(savedFeeds[0].etag, '"updated"');
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader fetch route fetches a single feed", async () => {
  const feeds: FeedData[] = [
    { id: "feed-a", url: "https://example.com/a.xml", format: "unknown" },
    { id: "feed-b", url: "https://example.com/b.xml", format: "unknown" },
  ];
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    await store.saveFeeds(feeds);
    const loadItems = spy(store, "loadItems");
    const handler = await app(feeds, store);
    const requested: string[] = [];
    using _ = stubFeedFetch((href) => {
      requested.push(href);
      return new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      });
    });

    const post = (path: string) =>
      handler.fetch(
        new Request(`http://localhost${path}`, { method: "POST" }),
        handlerInfo,
      );

    const response = await post("/fetch/feed-b");
    assertEquals(response.status, 200);
    const fragment = await response.text();
    assertStringIncludes(fragment, 'data-feed-id="feed-b"');
    assertStringIncludes(fragment, '<a href="/?source=feed-b">example.com</a>');
    assertEquals(fragment.includes('data-feed-id="feed-a"'), false);
    assertEquals(
      loadItems.calls.map((call) => call.args[0]),
      ["feed-b"],
    );
    assertEquals(requested.length > 0, true);
    assertEquals(requested.every((url) => url.includes("/b.xml")), true);
    assertEquals((await store.loadItems("feed-b")).length > 0, true);
    assertEquals((await store.loadItems("feed-a")).length, 0);

    assertEquals((await post("/fetch/missing")).status, 404);
    const get = await handler.fetch(
      new Request("http://localhost/fetch/feed-a"),
      handlerInfo,
    );
    assertEquals(get.status, 405);
    await get.body?.cancel();
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader fetch route reports failed fetches", async () => {
  const feed: FeedData = {
    id: "broken",
    url: "https://example.com/broken.xml",
    format: "unknown",
  };
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    await store.saveFeeds([feed]);
    const handler = await app([feed], store);
    using _ = stub(
      globalThis,
      "fetch",
      () => Promise.resolve(new Response("nope", { status: 500 })),
    );
    const response = await handler.fetch(
      new Request("http://localhost/fetch/broken", { method: "POST" }),
      handlerInfo,
    );
    assertEquals(response.status, 502);
    await response.body?.cancel();
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader subscribe route validates input and rejects duplicates", async () => {
  const feed: FeedData = {
    id: "existing-feed",
    url: "https://example.com/rss.xml",
    format: "unknown",
  };
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    await store.saveFeeds([feed]);
    const handler = await app([feed], store);
    const post = (body: unknown) =>
      handler.fetch(
        new Request("http://localhost/subscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        handlerInfo,
      );

    const getResponse = await handler.fetch(
      new Request("http://localhost/subscribe"),
      handlerInfo,
    );
    assertEquals(getResponse.status, 405);

    const invalidJson = await handler.fetch(
      new Request("http://localhost/subscribe", {
        method: "POST",
        body: "{not json",
      }),
      handlerInfo,
    );
    assertEquals(invalidJson.status, 400);

    const missing = await post({});
    assertEquals(missing.status, 400);

    const duplicate = await post({ url: feed.url });
    assertEquals(duplicate.status, 409);
    assertEquals((await duplicate.json()).error, "URL already exists!");
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader subscribe route saves a new feed and returns 201", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds: FeedData[] = [];
    const handler = await app(feeds, store);
    using _ = stubFeedFetch(() =>
      new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      })
    );

    const response = await handler.fetch(
      new Request("http://localhost/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/rss.xml" }),
      }),
      handlerInfo,
    );

    assertEquals(response.status, 201);
    assertStringIncludes(
      (await response.json()).html,
      `data-feed-id="${feeds[0].id}"`,
    );
    assertEquals(feeds.length, 1);
    assertEquals((await store.loadFeeds()).length, 1);
    assertEquals((await store.loadItems(feeds[0].id)).length > 0, true);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("feed actions render cards in the requested timezone", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feeds: FeedData[] = [{
      id: "existing",
      url: "https://example.org/rss.xml",
      format: "rss",
    }];
    const timeZones: (string | undefined)[] = [];
    const context = {
      feeds,
      store: new FsStorage(join(directory, "feeds.json")),
      fetchStates: new Map(),
      runFetch: () => Promise.resolve("updated" as const),
      renderCards(
        _only?: FeedData[],
        _locale?: string,
        timeZone?: string,
      ) {
        timeZones.push(timeZone);
        return Promise.resolve("");
      },
    };
    using _ = stubFeedFetch(() =>
      new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      })
    );

    for (
      const [path, body] of [
        ["/fetch-all", undefined],
        ["/fetch/existing", undefined],
        ["/subscribe", JSON.stringify({ url: "https://example.com/rss.xml" })],
      ] as const
    ) {
      const request = new Request(`http://localhost${path}`, {
        method: "POST",
        headers: {
          cookie: "feeds-timezone=Asia/Tokyo",
          "content-type": "application/json",
        },
        body,
      });
      const response = await handleFeedAction(
        request,
        new URL(request.url),
        context,
      );
      assertEquals(response?.status, path === "/subscribe" ? 201 : 200);
      await response?.body?.cancel();
    }

    assertEquals(timeZones, ["Asia/Tokyo", "Asia/Tokyo", "Asia/Tokyo"]);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader requires confirmation before subscribing to a discovered feed", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds: FeedData[] = [];
    const handler = await app(feeds, store);
    using _ = stubFeedFetch(() =>
      new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      })
    );
    const post = (body: unknown) =>
      handler.fetch(
        new Request("http://localhost/subscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        handlerInfo,
      );

    const discovery = await post({ url: "example.com" });
    assertEquals(await discovery.json(), {
      confirmationRequired: true,
      url: "https://example.com/feed",
    });
    assertEquals(feeds.length, 0);

    const unconfirmed = await post({
      url: "example.com",
      confirmedUrl: "https://example.com/other",
    });
    assertEquals((await unconfirmed.json()).confirmationRequired, true);
    assertEquals(feeds.length, 0);

    const confirmed = await post({
      url: "example.com",
      confirmedUrl: "https://example.com/feed",
    });
    assertEquals(confirmed.status, 201);
    await confirmed.body?.cancel();
    assertEquals(feeds.length, 1);
    assertEquals((await store.loadFeeds()).length, 1);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader unsubscribe route removes a feed and its saved items", async () => {
  const feed: FeedData = {
    id: "feed-to-remove",
    url: "https://example.com/rss.xml",
    format: "rss",
  };
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds = [feed];
    await store.saveFeeds(feeds);
    await store.saveItems(feed.id, [{
      id: "item-1",
      feed: feed.id,
      title: "Saved post",
      url: "https://example.com/post",
      content: null,
    }], feeds);
    const handler = await app(feeds, store);

    const sources = await handler.fetch(
      new Request("http://localhost/sources"),
      handlerInfo,
    );
    assertStringIncludes(
      await sources.text(),
      'data-unsubscribe="feed-to-remove"',
    );

    const getResponse = await handler.fetch(
      new Request("http://localhost/unsubscribe"),
      handlerInfo,
    );
    assertEquals(getResponse.status, 405);

    const invalidJson = await handler.fetch(
      new Request("http://localhost/unsubscribe", {
        method: "POST",
        body: "{not json",
      }),
      handlerInfo,
    );
    assertEquals(invalidJson.status, 400);

    const missingId = await handler.fetch(
      new Request("http://localhost/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      handlerInfo,
    );
    assertEquals(missingId.status, 400);

    const unknownFeed = await handler.fetch(
      new Request("http://localhost/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "missing" }),
      }),
      handlerInfo,
    );
    assertEquals(unknownFeed.status, 404);

    const response = await handler.fetch(
      new Request("http://localhost/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: feed.id }),
      }),
      handlerInfo,
    );
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { feedId: feed.id });
    assertEquals(feeds, []);
    assertEquals(await store.loadFeeds(), []);
    assertEquals(await store.loadItems(feed.id), []);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

const opmlFixture = `<?xml version="1.0" encoding="utf-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline text="One" type="rss" xmlUrl="https://example.com/one.xml"/>
    <outline text="Folder">
      <outline text="Two" type="rss" xmlUrl="https://example.com/two.xml"/>
    </outline>
  </body>
</opml>`;

const postImport = (
  handler: Deno.ServeDefaultExport,
  body: string,
  contentType = "application/xml",
) =>
  handler.fetch(
    new Request("http://localhost/import", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }),
    handlerInfo,
  );

Deno.test("reader export route downloads subscriptions as OPML", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds: FeedData[] = [
      { id: "a", url: "https://example.com/rss.xml", format: "rss" },
    ];
    const handler = await app(feeds, store);

    const response = await handler.fetch(
      new Request("http://localhost/export.opml"),
      handlerInfo,
    );
    assertEquals(response.status, 200);
    assertStringIncludes(
      response.headers.get("content-type") ?? "",
      "text/x-opml",
    );
    assertStringIncludes(
      response.headers.get("content-disposition") ?? "",
      "attachment",
    );
    assertStringIncludes(
      await response.text(),
      'xmlUrl="https://example.com/rss.xml"',
    );

    const post = await handler.fetch(
      new Request("http://localhost/export.opml", { method: "POST" }),
      handlerInfo,
    );
    assertEquals(post.status, 405);
    await post.body?.cancel();
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader import route adds and persists new feeds", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds: FeedData[] = [];
    const handler = await app(feeds, store);
    const loads = spy(store, "loadItems");

    const response = await postImport(handler, opmlFixture);
    assertEquals(response.status, 200);
    const data = await response.json();
    assertEquals(data.added, 2);
    // The new cards come from one snapshot: each feed's items load once.
    assertEquals(loads.calls.length, 2);
    loads.restore();
    assertEquals(data.skipped, []);
    assertEquals(feeds.length, 2);
    assertEquals((await store.loadFeeds()).length, 2);
    for (const feed of feeds) {
      assertStringIncludes(data.html, `data-feed-id="${feed.id}"`);
    }

    const again = await postImport(handler, opmlFixture, "text/x-opml");
    assertEquals(again.status, 200);
    const repeated = await again.json();
    assertEquals(repeated.added, 0);
    assertEquals(repeated.html, "");
    assertEquals(
      repeated.skipped.map((entry: { reason: string }) => entry.reason),
      ["duplicate", "duplicate"],
    );
    assertEquals(feeds.length, 2);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader import route rejects invalid requests", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const store = new FsStorage(join(directory, "feeds.json"));
    const feeds: FeedData[] = [];
    const handler = await app(feeds, store);

    const invalid = await postImport(handler, "not opml");
    assertEquals(invalid.status, 400);
    await invalid.body?.cancel();

    const wrongType = await postImport(handler, opmlFixture, "text/plain");
    assertEquals(wrongType.status, 415);
    await wrongType.body?.cancel();

    const tooLarge = await postImport(handler, "x".repeat(1024 * 1024 + 1));
    assertEquals(tooLarge.status, 413);
    await tooLarge.body?.cancel();

    const get = await handler.fetch(
      new Request("http://localhost/import"),
      handlerInfo,
    );
    assertEquals(get.status, 405);
    await get.body?.cancel();

    assertEquals(feeds.length, 0);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

const withItems = async (
  run: (handler: Deno.ServeDefaultExport, feed: FeedData) => Promise<void>,
  items: unknown[] = [{
    id: "item-1",
    feed: "feed-1",
    title: "Hello <b>world</b>",
    url: "https://example.com/hello",
    published: "2026-12-15T20:41:00Z",
    content:
      '<p>Body text</p><script>alert(1)</script><img src=x onerror="alert(2)">',
  }, {
    id: "https://example.com/second",
    feed: "feed-1",
    title: "Second",
    url: "https://example.com/second",
    published: "2026-12-14T10:00:00Z",
    content: "<p>More</p>",
  }],
) => {
  const directory = await Deno.makeTempDir();
  try {
    const feed: FeedData = {
      id: "feed-1",
      url: "https://example.com/rss.xml",
      format: "rss",
      fetch_timestamp: "2026-12-15T21:00:00Z",
    };
    await Deno.mkdir(join(directory, "items"));
    await Deno.writeTextFile(
      join(directory, "items", "feed-1.json"),
      JSON.stringify(items),
    );
    const store = new FsStorage(join(directory, "feeds.json"));
    await store.saveFeeds([feed]);
    const handler = await app([feed], store, undefined, {
      address: "127.0.0.1:8000",
      loopback: true,
      storage: "fs",
      root: "~/.stewpot/feeds",
    });
    await run(handler, feed);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
};

const get = async (handler: Deno.ServeDefaultExport, path: string) => {
  const response = await handler.fetch(
    new Request(`http://localhost${path}`),
    handlerInfo,
  );
  return { response, html: await response.text() };
};

Deno.test("reader shows the river grouped by day, newest first", async () => {
  await withItems(async (handler) => {
    const { response, html } = await get(handler, "/");
    assertEquals(response.status, 200);
    assertStringIncludes(html, "Everything");
    assertStringIncludes(html, "Hello &lt;b&gt;world&lt;/b&gt;");
    assertEquals(html.indexOf("Hello") < html.indexOf("Second"), true);
    assertStringIncludes(html, "nothing open");
  });
});

Deno.test("reader opens an item in a sandboxed reading pane", async () => {
  await withItems(async (handler) => {
    const { response, html } = await get(handler, "/?item=feed-1%2Fitem-1");
    assertEquals(response.status, 200);
    assertStringIncludes(html, 'class="page-river with-pane has-open"');
    assertStringIncludes(
      html,
      'sandbox="allow-popups allow-popups-to-escape-sandbox"',
    );
    assertStringIncludes(
      html,
      'src="/article?item=feed-1%2Fitem-1"',
    );
    assertEquals(html.includes("<script>alert(1)</script>"), false);
    assertEquals(html.includes('onerror="alert(2)"'), false);
    assertStringIncludes(html, "1 of 2");
    assertStringIncludes(
      html,
      'href="/?item=feed-1%2Fhttps%3A%2F%2Fexample.com%2Fsecond" rel="next"',
    );

    const pane = await get(
      handler,
      "/pane?item=feed-1%2Fhttps%3A%2F%2Fexample.com%2Fsecond",
    );
    assertEquals(pane.response.status, 200);
    assertStringIncludes(pane.html, "<iframe");
    assertStringIncludes(pane.html, "2 of 2");
    assertEquals(pane.html.includes("<html"), false);

    const article = await get(
      handler,
      "/article?item=feed-1%2Fitem-1",
    );
    assertEquals(article.response.status, 200);
    assertStringIncludes(article.html, '<h1 dir="auto">');
    assertStringIncludes(article.html, "<script>alert(1)</script>");
    assertStringIncludes(article.html, 'onerror="alert(2)"');
    assertStringIncludes(
      article.response.headers.get("content-security-policy") ?? "",
      "script-src 'none'",
    );

    const articleCss = await get(handler, "/article.css");
    assertEquals(articleCss.response.status, 200);
    assertEquals(
      articleCss.response.headers.get("content-type"),
      "text/css; charset=utf-8",
    );
    assertStringIncludes(articleCss.html, ".body > :first-child");
    assertStringIncludes(
      articleCss.html,
      "--ink: light-dark(#1d2127, #f2efe9)",
    );
    assertEquals(articleCss.html.includes(".sidebar {"), false);
    assertStringIncludes(
      article.html,
      `<style>${articleCss.html}</style>`,
    );
    const articleCssDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(articleCss.html),
    );
    const articleCssHash = btoa(
      String.fromCharCode(...new Uint8Array(articleCssDigest)),
    );
    assertStringIncludes(
      article.response.headers.get("content-security-policy") ?? "",
      `style-src 'sha256-${articleCssHash}'`,
    );

    const missing = await get(handler, "/pane?item=feed-1%2Fnope");
    assertEquals(missing.response.status, 404);
    const missingArticle = await get(handler, "/article?item=feed-1%2Fnope");
    assertEquals(missingArticle.response.status, 404);
  });
});

Deno.test("reader escapes article metadata and rejects unsafe base URLs", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feed: FeedData = {
      id: "feed-1",
      url: "https://example.com/rss.xml",
      format: "rss",
    };
    await Deno.mkdir(join(directory, "items"));
    await Deno.writeTextFile(
      join(directory, "items", `${feed.id}.json`),
      JSON.stringify([{
        id: "item-1",
        feed: feed.id,
        title: "<script>unsafe</script>",
        url: "javascript:alert(1)",
        content: "<p>Article body</p>",
      }]),
    );
    const handler = await app(
      [feed],
      new FsStorage(join(directory, "feeds.json")),
    );

    const article = await get(handler, "/article?item=feed-1%2Fitem-1");
    assertEquals(article.response.status, 200);
    assertStringIncludes(
      article.html,
      '<h1 dir="auto">&lt;script&gt;unsafe&lt;/script&gt;</h1>',
    );
    assertStringIncludes(article.html, '<base target="_blank">');
    assertStringIncludes(article.html, "<p>Article body</p>");
    assertEquals(
      article.response.headers.get("referrer-policy"),
      "no-referrer",
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader renders JSON text content as text", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feed: FeedData = {
      id: "feed-1",
      url: "https://example.com/feed.json",
      format: "json",
    };
    await Deno.mkdir(join(directory, "items"));
    await Deno.writeTextFile(
      join(directory, "items", `${feed.id}.json`),
      JSON.stringify([{
        id: "item-1",
        feed: feed.id,
        title: "Plain text",
        content: "A <em>literal</em> & $&\nSecond line",
        content_format: "text",
      }]),
    );
    const handler = await app(
      [feed],
      new FsStorage(join(directory, "feeds.json")),
    );

    const article = await get(handler, "/article?item=feed-1%2Fitem-1");
    assertEquals(article.response.status, 200);
    assertStringIncludes(
      article.html,
      "A &lt;em&gt;literal&lt;/em&gt; &amp; $&amp;<br>Second line",
    );
    assertEquals(article.html.includes("<em>literal</em>"), false);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader shows an item's new text after it changes", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feed: FeedData = {
      id: "feed-1",
      url: "https://example.com/rss.xml",
      format: "rss",
    };
    const write = (summary: string) =>
      Deno.writeTextFile(
        join(directory, "items", "feed-1.json"),
        JSON.stringify([{
          id: "item-1",
          feed: "feed-1",
          title: "Kept title",
          published: "2026-12-15T20:00:00Z",
          summary,
        }]),
      );
    await Deno.mkdir(join(directory, "items"));
    await write("<p>First version</p>");
    const store = new FsStorage(join(directory, "feeds.json"));
    const handler = await app([feed], store);

    assertStringIncludes((await get(handler, "/")).html, "First version");
    // Written by another process, such as `feeds fetch`.
    await write("<p>Second version</p>");
    const { html } = await get(handler, "/");
    assertStringIncludes(html, "Second version");
    assertEquals(html.includes("First version"), false);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader filters the river by source", async () => {
  await withItems(async (handler) => {
    const { response, html } = await get(handler, "/?source=feed-1");
    assertEquals(response.status, 200);
    assertStringIncludes(html, "<h1>example.com</h1>");
    assertStringIncludes(
      html,
      '<h2 id="subscribe-dialog-title">Subscribe</h2>',
    );
    assertStringIncludes(html, 'data-fetch="feed-1"');
    assertStringIncludes(html, "/?source=feed-1&amp;item=feed-1%2Fitem-1");

    const unknown = await get(handler, "/?source=nope");
    assertEquals(unknown.response.status, 404);
  });
});

Deno.test("reader shows an empty state for a source without items", async () => {
  await withItems(async (handler) => {
    const { html } = await get(handler, "/?source=feed-1");
    assertStringIncludes(html, "No posts yet from example.com");
  }, []);
});

Deno.test("reader shows first-run help without subscriptions", async () => {
  const handler = await app([], new FsStorage("unused"));
  const { response, html } = await get(handler, "/");
  assertEquals(response.status, 200);
  assertStringIncludes(html, "Add your first feed");
  assertStringIncludes(html, "nothing simmering yet");
  assertStringIncludes(html, 'id="subscribe-dialog"');
  assertStringIncludes(html, 'data-action="subscribe"');
  assertStringIncludes(html, '<h2 id="subscribe-dialog-title">Subscribe</h2>');
  assertStringIncludes(
    html,
    '<p class="subscribe-status" role="status" aria-live="polite"></p>',
  );
  assertEquals(html.includes('id="pane"'), false);
});

Deno.test("reader shows source cards", async () => {
  await withItems(async (handler) => {
    const { response, html } = await get(handler, "/sources");
    assertEquals(response.status, 200);
    assertStringIncludes(html, 'data-feed-id="feed-1"');
    assertStringIncludes(html, "rss · 2 items");
    assertStringIncludes(html, 'href="/export.opml"');
    assertStringIncludes(html, 'data-action="import"');

    const ukrainian = await handler.fetch(
      new Request("http://localhost/sources", {
        headers: { "accept-language": "uk-UA" },
      }),
      handlerInfo,
    );
    const ukrainianHtml = await ukrainian.text();
    assertStringIncludes(ukrainianHtml, "1 стрічка · 2 записи");
    assertStringIncludes(ukrainianHtml, "rss · 2 записи");
  });
});

Deno.test("reader shows server settings read-only", async () => {
  await withItems(async (handler) => {
    const { response, html } = await get(handler, "/settings");
    assertEquals(response.status, 200);
    assertStringIncludes(html, "127.0.0.1:8000");
    assertStringIncludes(html, "off · loopback");
    assertStringIncludes(html, "~/.stewpot/feeds");
    assertStringIncludes(html, `${denoConfig.name} ${denoConfig.version}`);
  });
});

Deno.test("reader marks a source whose last fetch failed", async () => {
  await withItems(async (handler) => {
    using _ = stubFeedFetch(() => new Response("nope", { status: 404 }));
    const failed = await handler.fetch(
      new Request("http://localhost/fetch/feed-1", { method: "POST" }),
      handlerInfo,
    );
    assertEquals(failed.status, 502);
    await failed.body?.cancel();

    const { html } = await get(handler, "/?source=feed-1");
    assertStringIncludes(html, "Unable to fetch this feed");
    assertStringIncludes(html, "older items, still readable");
    const sources = await get(handler, "/sources");
    assertStringIncludes(sources.html, "state-failed");
  });
});

Deno.test("reader settings show a banner for development builds", async () => {
  const handler = await app([], new FsStorage("unused"), undefined, {
    development: { from: "file://~/stewpot/feeds/cli/main.ts" },
  });
  const { html } = await get(handler, "/settings");
  assertStringIncludes(html, "Development build.");
  assertStringIncludes(html, "file://~/stewpot/feeds/cli/main.ts");
  assertStringIncludes(html, "upgrade unavailable");
  assertEquals(html.includes('data-copy="feeds upgrade"'), false);

  const installed = await get(
    await app([], new FsStorage("unused")),
    "/settings",
  );
  assertEquals(installed.html.includes("Development build."), false);
  assertStringIncludes(installed.html, 'data-copy="feeds upgrade"');
});

Deno.test("reader upgrade routes check, guard and install", async () => {
  const { ReaderUpgrader } = await import("./upgrade.ts");
  const runs: string[][] = [];
  const upgrader = new ReaderUpgrader({
    name: "@stewpot/feeds",
    version: "0.16.3",
    fetchLatest: () => Promise.resolve("0.17.0"),
    run: (args) => {
      runs.push(args);
      return Promise.resolve({ success: true, stderr: "" });
    },
  });
  const handler = await app(
    [],
    new FsStorage("unused"),
    undefined,
    {},
    upgrader,
  );

  const settings = await get(handler, "/settings");
  assertStringIncludes(settings.html, "Checking for updates…");

  const status = await get(handler, "/upgrade?check=1");
  assertEquals(JSON.parse(status.html).available, true);

  const form = await handler.fetch(
    new Request("http://localhost/upgrade", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "",
    }),
    handlerInfo,
  );
  assertEquals(form.status, 415);
  await form.body?.cancel();
  assertEquals(runs.length, 0);

  const install = await handler.fetch(
    new Request("http://localhost/upgrade", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    handlerInfo,
  );
  assertEquals(install.status, 200);
  assertEquals((await install.json()).installed, "0.17.0");
  assertEquals(runs.length, 1);

  const after = await get(handler, "/settings");
  assertStringIncludes(after.html, "Upgraded to <span data-installed>0.17.0");
  assertEquals(
    after.html.includes('data-restart-banner role="status" hidden'),
    false,
  );

  const repeat = await handler.fetch(
    new Request("http://localhost/upgrade", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    handlerInfo,
  );
  assertEquals(repeat.status, 409);
  await repeat.body?.cancel();
});

Deno.test("reader timezone preference is validated, saved, and reset", async () => {
  const handler = await app([], new FsStorage("unused"));

  const browserSyncDefault = await handler.fetch(
    new Request("https://localhost/timezone/browser", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timeZone: "Asia/Tokyo" }),
    }),
    handlerInfo,
  );
  assertEquals(browserSyncDefault.status, 200);
  assertEquals(
    typeof (await browserSyncDefault.json()).reload,
    "boolean",
  );
  assertStringIncludes(
    browserSyncDefault.headers.get("set-cookie") ?? "",
    "feeds-browser-timezone=Asia/Tokyo",
  );

  const automaticSettings = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { cookie: "feeds-browser-timezone=Asia/Tokyo" },
    }),
    handlerInfo,
  );
  assertStringIncludes(
    await automaticSettings.text(),
    'id="timezone" name="timezone" type="text" list="timezone-options" value="Asia/Tokyo"',
  );

  const invalid = await handler.fetch(
    new Request("https://localhost/timezone", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "timezone=not%2Fa-timezone",
    }),
    handlerInfo,
  );
  assertEquals(invalid.status, 400);

  const saved = await handler.fetch(
    new Request("https://localhost/timezone", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "timezone=America%2FLos_Angeles",
    }),
    handlerInfo,
  );
  assertEquals(saved.status, 303);
  assertEquals(saved.headers.get("location"), "/settings");
  assertStringIncludes(
    saved.headers.get("set-cookie") ?? "",
    "feeds-timezone=America/Los_Angeles",
  );
  assertStringIncludes(saved.headers.get("set-cookie") ?? "", "Secure");

  const settings = await handler.fetch(
    new Request("http://localhost/settings", {
      headers: { cookie: "feeds-timezone=America/Los_Angeles" },
    }),
    handlerInfo,
  );
  assertStringIncludes(
    await settings.text(),
    'id="timezone" name="timezone" type="text" list="timezone-options" value="America/Los_Angeles"',
  );

  const browserSync = await handler.fetch(
    new Request("http://localhost/timezone/browser", {
      method: "POST",
      headers: {
        cookie: "feeds-timezone=America/Los_Angeles",
        "content-type": "application/json",
      },
      body: JSON.stringify({ timeZone: "Europe/Paris" }),
    }),
    handlerInfo,
  );
  assertEquals(await browserSync.json(), { reload: false });
  assertEquals(browserSync.headers.get("set-cookie"), null);

  const reset = await handler.fetch(
    new Request("https://localhost/timezone/reset", { method: "POST" }),
    handlerInfo,
  );
  assertEquals(reset.status, 303);
  assertEquals(reset.headers.get("location"), "/settings");
  assertStringIncludes(
    reset.headers.get("set-cookie") ?? "",
    "feeds-timezone=; Path=/; Max-Age=0",
  );
});
