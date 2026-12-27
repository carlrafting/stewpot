import { strict as assert } from "node:assert";
import { app, type ReaderOperations } from "./main.ts";

Deno.test("reader renders injected data and routes operations to its host", async () => {
  const feeds = [{ id: "one", url: "https://example.com/feed", format: "rss" }];
  let fetched = false;
  const operations: ReaderOperations<(typeof feeds)[number]> = {
    fetchFeed() {
      fetched = true;
      return Promise.resolve("failed");
    },
    async handleAction(request, url, context) {
      if (url.pathname === "/fetch-all") {
        await context.runFetch(feeds[0]);
        return new Response("ok");
      }
      if (url.pathname === "/fetch/one") {
        return new Response(null, { status: 502 });
      }
      if (url.pathname === "/subscribe") {
        const body = await request.json();
        return body.confirmedUrl
          ? new Response(null, { status: 409 })
          : Response.json({ confirmationRequired: true, url: body.url });
      }
      return undefined;
    },
    exportOpml: () => "<opml/>",
    importOpml: () => Promise.resolve({ added: [], skipped: [] }),
    upgradeError: () => undefined,
  };
  const handler = await app(
    feeds,
    {
      loadItems: () => Promise.resolve([]),
      saveFeeds: () => Promise.resolve(),
    },
    operations,
    { name: "@stewpot/feeds", version: "1.2.3" },
  );
  const info: Deno.ServeHandlerInfo = {
    remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 80 },
    completed: Promise.resolve(),
  };
  const request = (path: string, init?: RequestInit) =>
    handler.fetch(new Request(`http://localhost${path}`, init), info);

  const page = await request("/");
  assert.match(await page.text(), /@stewpot\/feeds - v1\.2\.3/);
  assert.equal((await request("/reader.js")).status, 200);
  assert.equal((await request("/fetch-all", { method: "POST" })).status, 200);
  assert.equal(fetched, true);
  assert.equal((await request("/fetch/one", { method: "POST" })).status, 502);
  const subscribe = (body: object) =>
    request("/subscribe", { method: "POST", body: JSON.stringify(body) });
  assert.deepEqual(
    await (await subscribe({ url: "https://example.com/" })).json(),
    {
      confirmationRequired: true,
      url: "https://example.com/",
    },
  );
  assert.equal((await subscribe({ url: "x", confirmedUrl: "x" })).status, 409);
  assert.equal(await (await request("/export.opml")).text(), "<opml/>");
});

Deno.test("reader retains authentication, localization, and locale assets", async () => {
  const handler = await app(
    [],
    {
      loadItems: () => Promise.resolve([]),
      saveFeeds: () => Promise.resolve(),
    },
    {
      fetchFeed: () => Promise.resolve("failed"),
      handleAction: () => Promise.resolve(undefined),
      exportOpml: () => "",
      importOpml: () => Promise.resolve({ added: [], skipped: [] }),
      upgradeError: () => undefined,
    },
    { name: "test", version: "1" },
    { username: "user", password: "pass" },
  );
  const info: Deno.ServeHandlerInfo = {
    remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 80 },
    completed: Promise.resolve(),
  };
  assert.equal(
    (await handler.fetch(new Request("http://localhost/"), info)).status,
    401,
  );
  const headers = {
    authorization: `Basic ${btoa("user:pass")}`,
    "accept-language": "sv",
  };
  const page = await handler.fetch(
    new Request("http://localhost/", { headers }),
    info,
  );
  assert.match(await page.text(), /Källor/);
  const locale = await handler.fetch(
    new Request("http://localhost/locales/sv.json", { headers }),
    info,
  );
  assert.equal(
    await locale.text(),
    await Deno.readTextFile(
      new URL("./assets/locales/sv.json", import.meta.url),
    ),
  );
});
