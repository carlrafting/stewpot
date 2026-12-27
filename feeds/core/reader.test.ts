import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path/join";
import { stub } from "@std/testing/mock";
import { FsStorage } from "./storage.ts";
import type { FeedData } from "./main.ts";
import app from "./reader.ts";
import denoConfig from "../deno.json" with { type: "json" };

const rssFixture = await Deno.readTextFile(
  new URL("../fixtures/rss.xml", import.meta.url),
);

// Only intercept feed requests.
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
    assertStringIncludes(html, "<h3>example.com</h3>");
    assertStringIncludes(html, 'href="/styles.css"');
    assertStringIncludes(html, 'src="/reader.js"');
    assertStringIncludes(html, 'name="fetch-all"');
    assertStringIncludes(html, 'id="toggle-theme-template"');
    assertStringIncludes(html, 'id="toggle-details-template"');
    assertStringIncludes(html, 'id="fetch-items-template"');
    assertStringIncludes(html, 'for="feed-1"');
    assertStringIncludes(html, "https://example.com/article");
    assertStringIncludes(html, "&lt;script&gt;unsafe&lt;/script&gt;");
    assertEquals(html.includes("<script>unsafe</script>"), false);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("reader localizes from Accept-Language and persists language selection", async () => {
  const handler = await app([], new FsStorage("unused"));
  const swedish = await handler.fetch(
    new Request("http://localhost/", {
      headers: { "accept-language": "sv-SE, en;q=0.8" },
    }),
    handlerInfo,
  );
  const swedishHtml = await swedish.text();
  assertStringIncludes(swedishHtml, '<html lang="sv"');
  assertStringIncludes(swedishHtml, '<h1 class="tac">Flödeskällor</h1>');
  assertStringIncludes(swedishHtml, "Prenumerera");
  assertStringIncludes(swedishHtml, '<option value="sv" selected>');
  assertEquals(swedishHtml.includes("data-messages="), false);
  assertStringIncludes(swedish.headers.get("vary") ?? "", "Cookie");

  const messages = await handler.fetch(
    new Request("http://localhost/locales/sv.json"),
    handlerInfo,
  );
  assertEquals(messages.status, 200);
  assertEquals(
    messages.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  assertEquals((await messages.json()).feed_sources, "Flödeskällor");

  const selectLocale = await handler.fetch(
    new Request("https://localhost/locale", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "locale=sv",
    }),
    handlerInfo,
  );
  assertEquals(selectLocale.status, 303);
  assertEquals(selectLocale.headers.get("location"), "/");
  assertStringIncludes(
    selectLocale.headers.get("set-cookie") ?? "",
    "feeds-locale=sv",
  );
  assertStringIncludes(
    selectLocale.headers.get("set-cookie") ?? "",
    "Secure",
  );

  const persisted = await handler.fetch(
    new Request("http://localhost/", {
      headers: {
        cookie: "feeds-locale=sv",
        "accept-language": "en",
      },
    }),
    handlerInfo,
  );
  assertStringIncludes(await persisted.text(), '<html lang="sv"');
});

Deno.test("reader rejects unsupported language selections", async () => {
  const handler = await app([], new FsStorage("unused"));
  const response = await handler.fetch(
    new Request("http://localhost/locale", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "locale=fr",
    }),
    handlerInfo,
  );
  assertEquals(response.status, 400);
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
  assertStringIncludes(
    await cssResponse.text(),
    "@layer reset, base, colors, theme, utils, scratch;",
  );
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
    assertStringIncludes(html, "<h3>example.com</h3>");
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
    const handler = await app(feeds, store);
    const requested: string[] = [];
    using _ = stubFeedFetch((href) => {
      requested.push(href);
      return new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      });
    });

    const post = (path: string, headers?: HeadersInit) =>
      handler.fetch(
        new Request(`http://localhost${path}`, { method: "POST", headers }),
        handlerInfo,
      );

    const response = await post("/fetch/feed-b", {
      cookie: "feeds-locale=sv",
    });
    assertEquals(response.status, 200);
    const fragment = await response.text();
    assertStringIncludes(fragment, 'data-feed-id="feed-b"');
    assertStringIncludes(fragment, "<h3>example.com</h3>");
    assertStringIncludes(fragment, " inlägg</span>");
    assertEquals(fragment.includes('data-feed-id="feed-a"'), false);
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

Deno.test("reader subscription requires confirmation for a discovered feed", async () => {
  const directory = await Deno.makeTempDir();
  try {
    const feeds: FeedData[] = [];
    const handler = await app(
      feeds,
      new FsStorage(join(directory, "feeds.json")),
    );
    using _ = stubFeedFetch(() =>
      new Response(rssFixture, {
        headers: { "content-type": "application/rss+xml" },
      })
    );
    const subscribe = (confirmedUrl?: string) =>
      handler.fetch(
        new Request("http://localhost/subscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/", confirmedUrl }),
        }),
        handlerInfo,
      );

    const confirmation = await subscribe();
    assertEquals(confirmation.status, 200);
    assertEquals(await confirmation.json(), {
      confirmationRequired: true,
      url: "https://example.com/feed",
    });
    assertEquals(feeds.length, 0);
    const confirmed = await subscribe("https://example.com/feed");
    assertEquals(confirmed.status, 201);
    assertEquals(feeds.length, 1);
    assertEquals(feeds[0].url, "https://example.com/feed");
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

    const response = await postImport(handler, opmlFixture);
    assertEquals(response.status, 200);
    const data = await response.json();
    assertEquals(data.added, 2);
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
