import { assertEquals } from "@std/assert";
import {
  clearLocaleCookie,
  countLabel,
  getTranslations,
  localeCookie,
  resolveReaderLocale,
} from "./i18n.ts";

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
        headers: { "accept-language": "es-MX, fr;q=0.9, en;q=0.8" },
      }),
    ),
    "es",
  );
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: { "accept-language": "nl-NL,nl;q=0.9,en;q=0.8" },
      }),
    ),
    "nl",
  );
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: { "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" },
      }),
    ),
    "pt",
  );
  assertEquals(
    resolveReaderLocale(
      new Request("https://example.com/", {
        headers: { "accept-language": "it, en;q=0.9" },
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
  assertEquals(getTranslations("sv").nothing_open, "Inget öppet");
  assertEquals(getTranslations("sv").move_items, "Flytta");
  assertEquals(getTranslations("sv").hide, "Dölj");
  assertEquals(getTranslations("sv").hide_sidebar, "Dölj sidofält");
  assertEquals(getTranslations("sv").previous, "Föregående");
  assertEquals(getTranslations("sv").next, "Nästa");
  assertEquals(getTranslations("sv").latest, "senaste");
  assertEquals(getTranslations("sv").no_change, "ingen ändring");
  assertEquals(getTranslations("sv").no_items, "inga inlägg");
  assertEquals(getTranslations("sv").reading_pane, "Läspanel");
  assertEquals(getTranslations("de").feed_sources, "Feed-Quellen");
  assertEquals(getTranslations("fr").feed_sources, "Sources de flux");
  assertEquals(getTranslations("es").feed_sources, "Fuentes de feeds");
  assertEquals(getTranslations("uk").settings, "Налаштування");
  assertEquals(
    localeCookie("sv", true),
    "feeds-locale=sv; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly; Secure",
  );
  assertEquals(
    clearLocaleCookie(true),
    "feeds-locale=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly; Secure",
  );
});

Deno.test("reader locale bundles contain the same translation keys", () => {
  const englishKeys = Object.keys(getTranslations("en")).sort();
  for (
    const locale of [
      "de",
      "sv",
      "fr",
      "es",
      "zh",
      "ru",
      "uk",
      "fi",
      "ja",
      "ar",
      "fa",
      "hi",
      "nl",
      "pt",
    ] as const
  ) {
    assertEquals(Object.keys(getTranslations(locale)).sort(), englishKeys);
    for (const key of englishKeys) {
      const english =
        getTranslations("en")[key as keyof ReturnType<typeof getTranslations>];
      const translated = getTranslations(
        locale,
      )[key as keyof ReturnType<typeof getTranslations>];
      assertEquals(
        [...translated.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort(),
        [...english.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort(),
        `${locale}: ${key}`,
      );
    }
  }
});

Deno.test("Ukrainian count labels use the correct plural forms", () => {
  for (
    const [count, feed, item, source] of [
      [0, "стрічок", "записів", "джерел"],
      [1, "стрічка", "запис", "джерела"],
      [2, "стрічки", "записи", "джерел"],
      [5, "стрічок", "записів", "джерел"],
      [11, "стрічок", "записів", "джерел"],
      [21, "стрічка", "запис", "джерела"],
      [22, "стрічки", "записи", "джерел"],
    ] as const
  ) {
    assertEquals(countLabel("uk", "feed", count), feed);
    assertEquals(countLabel("uk", "item", count), item);
    assertEquals(countLabel("uk", "source", count), source);
  }
  assertEquals(countLabel("en", "feed", 2), "feeds");
});

Deno.test("reader resolves new browser languages and saved preferences", () => {
  for (
    const locale of [
      "zh",
      "ru",
      "uk",
      "fi",
      "ja",
      "ar",
      "fa",
      "hi",
      "nl",
      "pt",
    ] as const
  ) {
    assertEquals(
      resolveReaderLocale(
        new Request("https://example.com/", {
          headers: { "accept-language": `${locale}-XX,en;q=0.8` },
        }),
      ),
      locale,
    );
    assertEquals(
      resolveReaderLocale(
        new Request("https://example.com/", {
          headers: {
            cookie: `feeds-locale=${locale}`,
            "accept-language": "en",
          },
        }),
      ),
      locale,
    );
  }
});
