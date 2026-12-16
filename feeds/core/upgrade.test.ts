import { assertEquals, assertRejects } from "@std/assert";
import { detectLaunchMode, ReaderUpgrader, UpgradeError } from "./upgrade.ts";

const make = (
  mode: "service" | "manual" | "development",
  latest = "0.17.0",
  success = true,
) => {
  const runs: string[][] = [];
  const installed: string[] = [];
  const upgrader = new ReaderUpgrader({
    name: "@stewpot/feeds",
    version: "0.16.3",
    mode,
    fetchLatest: () => Promise.resolve(latest),
    run: (args) => {
      runs.push(args);
      return Promise.resolve({ success, stderr: "error: boom" });
    },
    onInstalled: (version) => installed.push(version),
  });
  return { upgrader, runs, installed };
};

Deno.test("detectLaunchMode tells dev, service and manual apart", () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];
  assertEquals(
    detectLaunchMode(true, env({ INVOCATION_ID: "x" })),
    "development",
  );
  assertEquals(detectLaunchMode(false, env({ INVOCATION_ID: "x" })), "service");
  assertEquals(
    detectLaunchMode(false, env({ STEWPOT_SERVICE: "1" })),
    "service",
  );
  assertEquals(detectLaunchMode(false, env({})), "manual");
});

Deno.test("ReaderUpgrader reports an available upgrade", async () => {
  const { upgrader } = make("manual");
  assertEquals(upgrader.status().available, false);
  const status = await upgrader.check();
  assertEquals(status.latest, "0.17.0");
  assertEquals(status.available, true);
});

Deno.test("ReaderUpgrader installs the pinned latest version once", async () => {
  const { upgrader, runs, installed } = make("service");
  const status = await upgrader.install();
  assertEquals(runs.length, 1);
  assertEquals(runs[0].includes("-f"), true);
  assertEquals(runs[0].at(-1), "jsr:@stewpot/feeds@0.17.0/cli");
  assertEquals(installed, ["0.17.0"]);
  assertEquals(status.installed, "0.17.0");
  assertEquals(status.available, false);
  const again = await assertRejects(() => upgrader.install(), UpgradeError);
  assertEquals(again.status, 409);
  assertEquals(runs.length, 1);
});

Deno.test("ReaderUpgrader refuses in development and when up to date", async () => {
  const dev = make("development");
  const error = await assertRejects(() => dev.upgrader.install(), UpgradeError);
  assertEquals(error.status, 409);
  assertEquals(dev.runs.length, 0);
  assertEquals((await dev.upgrader.check()).latest, undefined);

  const current = make("manual", "0.16.3");
  await assertRejects(() => current.upgrader.install(), UpgradeError);
  assertEquals(current.runs.length, 0);
});

Deno.test("ReaderUpgrader reports a failed install", async () => {
  const { upgrader, installed } = make("manual", "0.17.0", false);
  const error = await assertRejects(() => upgrader.install(), UpgradeError);
  assertEquals(error.status, 500);
  assertEquals(error.message, "deno install failed: error: boom");
  assertEquals(installed, []);
  assertEquals(upgrader.status().busy, false);
});
