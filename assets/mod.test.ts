import { strict as assert } from "node:assert";
import { designCssUrl, logoUrl } from "./mod.ts";

Deno.test("shared asset URLs fetch the design and inline wordmark", async () => {
  const css = await fetch(designCssUrl);
  const logo = await fetch(logoUrl);

  assert.equal(css.ok, true);
  assert.match(await css.text(), /--ink: light-dark/);
  assert.equal(logo.ok, true);
  assert.match(await logo.text(), /stroke="currentColor"/);
});
