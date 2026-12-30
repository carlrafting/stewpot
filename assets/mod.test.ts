import { strict as assert } from "node:assert";
import { designCssUrl, logoUrl, tokensCssUrl } from "./mod.ts";

Deno.test("shared asset URLs fetch the design and inline wordmark", async () => {
  const tokens = await fetch(tokensCssUrl);
  const css = await fetch(designCssUrl);
  const logo = await fetch(logoUrl);

  assert.equal(tokens.ok, true);
  assert.match(await tokens.text(), /--ink: light-dark/);
  assert.equal(css.ok, true);
  assert.match(await css.text(), /\.sidebar\s*\{/);
  assert.equal(logo.ok, true);
  assert.match(await logo.text(), /stroke="currentColor"/);
});
