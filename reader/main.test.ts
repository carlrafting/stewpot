import { strict as assert } from "node:assert";
import { app, type ReaderOperations } from "./main.ts";

Deno.test("reader renders injected data and routes operations to its host", async () => {
  const feeds = [{ id: "one", url: "https://example.com/feed", format: "rss" }];
  let saved = false;
  const operations: ReaderOperations<(typeof feeds)[number]> = {
    fetchAll() {
      return Promise.resolve();
    },
    fetchFeed() {
      return Promise.resolve("failed");
    },
    subscribe(input, confirmedUrl) {
      if (confirmedUrl) {
        return Promise.resolve({
          kind: "error",
          status: 409,
          message: "duplicate",
        });
      }
      return Promise.resolve({ kind: "confirmation", url: String(input) });
    },
    exportOpml: () => "<opml/>",
    importOpml: () => Promise.resolve({ added: [], skipped: [] }),
  };
  const handler = await app(
    feeds,
    {
      loadItems: () => Promise.resolve([]),
      saveFeeds: () => {
        saved = true;
        return Promise.resolve();
      },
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
  assert.equal(saved, true);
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
      fetchAll: () => Promise.resolve(),
      fetchFeed: () => Promise.resolve("failed"),
      subscribe: () => Promise.resolve({ kind: "cancelled" }),
      exportOpml: () => "",
      importOpml: () => Promise.resolve({ added: [], skipped: [] }),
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
  assert.match(await page.text(), /Flödeskällor/);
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
