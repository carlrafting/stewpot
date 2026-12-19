import { assertEquals, assertRejects } from "@std/assert";
import { ReaderUpgrader, UpgradeError } from "./upgrade.ts";

const make = (
  latest = "0.17.0",
  success = true,
) => {
  const runs: string[][] = [];
  const upgrader = new ReaderUpgrader({
    name: "@stewpot/feeds",
    version: "0.16.3",
    fetchLatest: () => Promise.resolve(latest),
    run: (args) => {
      runs.push(args);
      return Promise.resolve({ success, stderr: "error: boom" });
    },
  });
  return { upgrader, runs };
};

Deno.test("ReaderUpgrader reports an available upgrade", async () => {
  const { upgrader } = make();
  assertEquals(upgrader.status().available, false);
  const status = await upgrader.check();
  assertEquals(status.latest, "0.17.0");
  assertEquals(status.available, true);
});

Deno.test("ReaderUpgrader installs the pinned latest version once", async () => {
  const { upgrader, runs } = make();
  const status = await upgrader.install();
  assertEquals(runs.length, 1);
  assertEquals(runs[0].includes("-f"), true);
  assertEquals(runs[0].at(-1), "jsr:@stewpot/feeds@0.17.0/cli");
  assertEquals(status.installed, "0.17.0");
  assertEquals(status.available, false);
  const again = await assertRejects(() => upgrader.install(), UpgradeError);
  assertEquals(again.status, 409);
  assertEquals(runs.length, 1);
});

Deno.test("ReaderUpgrader refuses when up to date", async () => {
  const current = make("0.16.3");
  await assertRejects(() => current.upgrader.install(), UpgradeError);
  assertEquals(current.runs.length, 0);
});

Deno.test("ReaderUpgrader reports a failed install", async () => {
  const { upgrader } = make("0.17.0", false);
  const error = await assertRejects(() => upgrader.install(), UpgradeError);
  assertEquals(error.status, 500);
  assertEquals(error.message, "deno install failed: error: boom");
  assertEquals(upgrader.status().busy, false);
});
