import { compare, parse } from "@std/semver";

/** Compares two valid semantic versions. */
export function compareVersions(left: string, right: string): number {
  return compare(parse(left), parse(right));
}

/** Builds install arguments that allow the newest, newly-published JSR version. */
export function createUpgradeArgs(
  packageName: string,
  version: string,
): string[] {
  return [
    "install",
    "-RWNE",
    "-g",
    "-r",
    "-f",
    "--min-dep-age=0",
    "--allow-run",
    `jsr:${packageName}@${version}/cli`,
  ];
}

/** Asks JSR for the latest published version of a package. */
export async function fetchLatestVersion(
  packageName: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<string> {
  const url = new URL(`https://jsr.io/${packageName}/meta.json`);
  url.searchParams.set("_", Date.now().toString());
  const response = await fetch(url, {
    cache: "no-store",
    headers: { "cache-control": "no-cache" },
  });
  if (!response.ok) {
    throw new Error(
      `JSR returned ${response.status} ${response.statusText} while checking for updates`,
    );
  }

  const metadata: unknown = await response.json();
  if (
    typeof metadata !== "object" || metadata === null ||
    !("latest" in metadata) || typeof metadata.latest !== "string"
  ) {
    throw new Error("JSR returned invalid package metadata");
  }
  return metadata.latest;
}
