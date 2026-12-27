import { assertEquals } from "@std/assert";
import {
  hasReaderTimeZoneOverride,
  isReaderTimeZone,
  resolveReaderTimeZone,
} from "../../reader/timezone.ts";

Deno.test("timezone preferences accept only supported identifiers", () => {
  assertEquals(isReaderTimeZone("America/Los_Angeles"), true);
  assertEquals(isReaderTimeZone("UTC"), true);
  assertEquals(isReaderTimeZone("+02:00"), false);
  assertEquals(isReaderTimeZone("not/a-timezone"), false);
  assertEquals(isReaderTimeZone(undefined), false);
});

Deno.test("timezone resolution prefers override, browser zone, then system", () => {
  const system = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  assertEquals(
    resolveReaderTimeZone(
      new Request("http://localhost/", {
        headers: { cookie: "feeds-timezone=invalid" },
      }),
    ),
    system,
  );
  assertEquals(
    resolveReaderTimeZone(
      new Request("http://localhost/", {
        headers: { cookie: "feeds-browser-timezone=Europe/Paris" },
      }),
    ),
    "Europe/Paris",
  );
  assertEquals(
    resolveReaderTimeZone(
      new Request("http://localhost/", {
        headers: {
          cookie:
            "feeds-timezone=America/Los_Angeles; feeds-browser-timezone=Europe/Paris",
        },
      }),
    ),
    "America/Los_Angeles",
  );
  assertEquals(
    hasReaderTimeZoneOverride(
      new Request("http://localhost/", {
        headers: { cookie: "feeds-timezone=America/Los_Angeles" },
      }),
    ),
    true,
  );
});
