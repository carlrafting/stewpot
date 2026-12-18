import { assertEquals } from "@std/assert";
import { getTranslations, localeCookie, resolveReaderLocale } from "./i18n.ts";

Deno.test("reader locale follows the best supported Accept-Language preference", () => {
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: { "accept-language": "sv-SE, en;q=0.8" },
      }),
    ),
    "sv",
  );
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: { "accept-language": "de, en;q=0.9, sv;q=0.8" },
      }),
    ),
    "en",
  );
});

Deno.test("reader locale cookie overrides the browser language", () => {
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: {
          cookie: "other=value; feeds-locale=sv",
          "accept-language": "en",
        },
      }),
    ),
    "sv",
  );
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: {
          cookie: "feeds-locale=unsupported",
          "accept-language": "sv",
        },
      }),
    ),
    "sv",
  );
});

Deno.test("reader locale provides translated labels and a secure preference cookie", () => {
  assertEquals(getTranslations("sv").feed_sources, "Flödeskällor");
  assertEquals(
    localeCookie("sv", true),
    "feeds-locale=sv; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly; Secure",
  );
});
