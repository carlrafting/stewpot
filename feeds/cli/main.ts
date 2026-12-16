import { parseArgs, type ParseOptions } from "@std/cli";
import * as colors from "@std/fmt/colors";
import { join } from "@std/path/join";
import { ensureDir } from "@std/fs";
import { parseFeed } from "feedsmith";
import {
  type Configuration,
  loadConfig,
  writeConfigToPath,
} from "../core/config.ts";
import {
  type FeedData,
  type FeedItem,
  fetchAllFeeds as fetchAllFeedSources,
  type FetchedFeed,
  fetchFeedItemsFromURL,
  fetchFeedMetadata,
  type FetchResults,
  findFeedByUrl,
  mapToFeedItems,
  persistFeedSubscription,
  resolveFeedInput,
  subscribeToFeed,
  SubscriptionError,
} from "../core/main.ts";
import { feedsToOpml, importOpml } from "../core/opml.ts";

export { findFeedByUrl, persistFeedSubscription, resolveFeedInput };
import {
  createStorage,
  type FsStorage,
  type KvStorage,
  type Storage,
} from "../core/storage.ts";
import pkg from "../deno.json" with { type: "json" };
import { createServer } from "../core/server.ts";
import {
  type CLIDeps,
  type Command,
  handleArgs,
  type Input,
  type Options,
  type ParsedArguments,
  resolvePath,
} from "@stewpot/cli";
import { compareVersions, createUpgradeArgs } from "./upgrade.ts";

export type { CLIDeps, Command, Input, Options, ParsedArguments };
export type { Configuration, Storage };
export type { FsStorageConfig, KvStorageConfig } from "../core/config.ts";
export type { FsStorage, KvStorage };

/**
 * This module contains code related to feeds CLI
 * @module
 */

/** where configuration is stored */
const CONFIG_FILENAME = "config.js";
/** where feed sources metadata are stored */
const SOURCES_FILENAME = "sources.json";
/** where feed items are stored */
const ITEMS_DIRNAME = "items";
/** where KV data is stored */
const KV_FILENAME = "kv.db";

export { CONFIG_FILENAME, ITEMS_DIRNAME, KV_FILENAME, SOURCES_FILENAME };

/** paths used for file & kv storage */
export interface Paths {
  /** path to root directory */
  root: string;
  /** path to sources file */
  sources: string;
  /** path to config file */
  config?: string;
  /** path items directory */
  items?: string;
  /** path to kv file */
  kv?: string;
}

const resolveRootDirectory = () => resolvePath("feeds");

/** Resolves the feed CLI's storage and configuration paths. */
export async function resolvePaths(base?: string): Promise<Paths | undefined> {
  const root = base ?? resolveRootDirectory();

  if (!root) return;

  await ensureDir(root);
  const config = join(root, CONFIG_FILENAME);
  const sources = join(root, SOURCES_FILENAME);
  const items = join(root, ITEMS_DIRNAME);
  const kv = join(root, KV_FILENAME);

  return {
    root,
    config,
    sources,
    items,
    kv,
  };
}

class CommandError extends Error {
  constructor(
    message: string,
    public exitCode: number = 1,
  ) {
    super(message);
  }
}

/**
 * shared dependencies commands can make use of
 */
export interface Deps extends CLIDeps {
  /** Feed subscriptions available to the command. */
  feeds: FeedData[];
  /** storage type used by CLI */
  store: FsStorage | KvStorage;
  /** common paths used by CLI */
  paths: Paths;
  /** CLI configuration {@linkcode Configuration} */
  config: Configuration;
  /** only used for backwards compability @deprecated */
  args: ParsedArguments;
}

/** Returns the first positional argument after the command name. */
export function getCommandInput(args: ParsedArguments): string | undefined {
  const [, input] = args._;
  return typeof input === "string" ? input : undefined;
}

/** Removes the subscription matching the given URL or hostname. */
export function removeFeedByUrl(
  feeds: FeedData[],
  value: URL | string | undefined,
): FeedData[] {
  const target = findFeedByUrl(feeds, value);
  if (!target) return feeds;
  return feeds.filter((feed) => feed.id !== target.id);
}

const init: Command = {
  name: "init",
  description: "init cli config",
  help: `Usage:
  feeds init

Create the default configuration file for feeds. If a configuration file
already exists, it is left unchanged.`,
  async run(
    _input: Input,
    options: Options,
    deps: Deps,
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(init);
    }
    const { paths } = deps;
    if (paths.config) {
      try {
        const existingConfig = await Deno.readTextFile(paths.config);
        if (existingConfig.trim() === "404 Not Found") {
          await writeConfigToPath(paths.config);
          console.log(
            colors.green("ok"),
            `replaced invalid config file at ${paths.config}`,
          );
        } else {
          console.log(colors.cyan("info"), "config already exists!");
        }
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
        await writeConfigToPath(paths.config);
        console.log(
          colors.green("ok"),
          `wrote config file to ${paths.config}`,
        );
      }
      return 0;
    }
    console.error(colors.red("error"), "config file path was undefined");
    return 1;
  },
};

const list: Command = {
  name: "list",
  description: "list subscribed feed sources",
  help: `Usage:
  feeds list [--update]

Options:
  --update  Refresh the metadata for each subscribed feed before saving it.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    feeds: FeedData[],
    store: FsStorage | KvStorage,
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(list);
    }

    if (feeds.length === 0) {
      console.error(colors.red("error"), "there are no feeds");
      return 1;
    }

    if (options?.update) {
      await updateFeedSource(feeds, store);
      return 0;
    }

    for (const feed of feeds) {
      console.dir(feed);
    }

    return 0;
  },
};

const subscribe: Command = {
  name: "subscribe",
  description: "subscribe to new feed source",
  help: `Usage:
  feeds subscribe <url>

Arguments:
  url  Feed URL, or a website hostname to discover its feed.

A hostname without a scheme is treated as HTTPS. When subscribing to a
hostname, the discovered feed URL is shown for confirmation. The feed and its
current items are then saved.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    args: ParsedArguments,
    feeds: FeedData[],
    store: Storage,
  ) {
    if (options.help) {
      return printCommandHelp(subscribe);
    }

    try {
      const metadata = await subscribeToFeed(
        getCommandInput(args),
        feeds,
        store,
        (url) => {
          const ok = prompt(
            `subscribe to discovered feed for "${url.hostname}" at "${url.href}"? [y/N]`,
          )?.toLocaleLowerCase();
          return ok === "y" || ok === "yes";
        },
      );
      if (!metadata) return 1;

      console.log(
        colors.green("done"),
        `saved feed items for ${new URL(metadata.url).hostname}`,
      );
      console.log(colors.green("subscribed!"), metadata.url);
      return 0;
    } catch (error) {
      if (error instanceof SubscriptionError) {
        console.error(colors.red("error"), error.message);
        return 1;
      }
      throw error;
    }
  },
};

const unsubscribe: Command = {
  name: "unsubscribe",
  description: "unsubscribe to feed source",
  help: `Usage:
  feeds unsubscribe <url>

Arguments:
  url  URL of the subscribed feed, or its hostname.

Remove the matching subscription and its cached items.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    args: ParsedArguments,
    feeds: FeedData[],
    store: Storage,
  ): Promise<number | void> {
    if (options.help) {
      return printCommandHelp(unsubscribe);
    }

    const input = getCommandInput(args);
    if (typeof input !== "string") {
      console.error(colors.red("error"), "invalid input format!");
      return 1;
    }

    const url = resolveFeedInput(input);
    const exists = url ? findFeedByUrl(feeds, url) : undefined;
    if (!exists || !url) {
      console.error(
        colors.red("error"),
        `feed source doesn't exist for ${url?.hostname ?? input}`,
      );
      return 1;
    }

    const filtered = removeFeedByUrl(feeds, url);
    await store.saveFeeds(filtered);
    console.log(colors.green("ok"), `unsubscribed to ${url.href}`);
    await store.removeItems(exists.id);
    console.log(colors.green("done"), `remove feed items for ${url.hostname}`);
    return 0;
  },
};

const exportCommand: Command = {
  name: "export",
  description: "export subscriptions as OPML",
  help: `Usage:
  feeds export [file]

Arguments:
  file  Path to write the OPML document to. Prints to standard output when
        omitted, so it can be redirected.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    args: ParsedArguments,
    feeds: FeedData[],
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(exportCommand);
    }

    const opml = feedsToOpml(feeds);
    const file = getCommandInput(args);
    if (file === undefined) {
      console.log(opml);
      return 0;
    }

    await Deno.writeTextFile(file, opml);
    console.error(
      colors.green("ok"),
      `exported ${feeds.length} feeds to ${file}`,
    );
    return 0;
  },
};

const importCommand: Command = {
  name: "import",
  description: "import subscriptions from OPML",
  help: `Usage:
  feeds import <file>

Arguments:
  file  Path to an OPML file.

Subscribe to every feed in the file that is not already subscribed to.
Nothing is fetched; run \`feeds fetch\` to download items.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    args: ParsedArguments,
    feeds: FeedData[],
    store: Storage,
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(importCommand);
    }

    const file = getCommandInput(args);
    if (file === undefined) {
      console.error(colors.red("error"), "missing OPML file path!");
      return 1;
    }

    let xml: string;
    try {
      xml = await Deno.readTextFile(file);
    } catch (error) {
      console.error(
        colors.red("error"),
        `could not read ${file}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return 1;
    }

    let result;
    try {
      result = await importOpml(xml, feeds, store);
    } catch (_error) {
      console.error(colors.red("error"), `${file} is not a valid OPML file`);
      return 1;
    }

    for (const { url, reason } of result.skipped) {
      console.log(colors.yellow("skipped"), `${url} (${reason})`);
    }
    console.log(
      colors.green("ok"),
      `imported ${result.added.length} feeds, skipped ${result.skipped.length}`,
    );
    if (result.added.length > 0) {
      console.log(colors.cyan("info"), "run `feeds fetch` to download items");
    }
    return 0;
  },
};

async function tryFetchAndParse(
  feed: FeedData,
): Promise<
  FetchedFeed | undefined
> {
  try {
    const url = new URL(feed.url);
    const metadata: FeedData = {
      ...await fetchFeedMetadata(url),
      id: feed.id,
    };
    const results: FetchResults = await fetchFeedItemsFromURL(
      url,
      feed,
    );
    const status = results.fetch.status;
    if (status === "not-modified") return;
    const body = results.body;
    if (!body) {
      console.warn(
        colors.yellow("warning"),
        `empty body for feed ${feed.url}`,
      );
      return;
    }
    try {
      const parsed = parseFeed(body);
      return {
        metadata,
        parsed,
        body,
        url,
      };
    } catch (error) {
      if (error) {
        console.error(colors.red("error"), { error });
        return;
      }
      throw error;
    }
  } catch (error) {
    if (error) {
      console.error(colors.red("error"), { error });
      return;
    }
    throw error;
  }
}

async function processFetchAndParseResult(
  feed: FeedData,
  results: FetchedFeed,
  store: FsStorage | KvStorage,
  feeds: FeedData[],
) {
  const items: FeedItem[] = mapToFeedItems(
    results.parsed,
    results.body,
    results.metadata,
    results.url,
  );
  await store.saveItems(feed.id, items, feeds);
}

async function fetchSingleFeed(
  input: string | number,
  feeds: FeedData[],
  store: FsStorage | KvStorage,
): Promise<FetchedFeed | undefined> {
  if (typeof input !== "string") return;
  const url = resolveFeedInput(input);
  if (!url) return;
  const exists = findFeedByUrl(feeds, url);
  if (!exists) {
    console.error(
      colors.red("error"),
      "Couldn't find a feed source with the provided URL.",
      url.hostname,
    );
    return;
  }
  const results = await tryFetchAndParse(exists);
  if (!results) return;
  await processFetchAndParseResult(exists, results, store, feeds);
  return results;
}

const fetch: Command = {
  name: "fetch",
  description: "fetch updated feed sources and items",
  help: `Usage:
  feeds fetch [url]

Arguments:
  url  URL or hostname of one subscribed feed to refresh.

With no URL, refresh all subscribed feeds. Updated items and feed metadata are
saved to the configured storage.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    feeds: FeedData[],
    store: FsStorage | KvStorage,
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(fetch);
    }

    const [, input] = _input;

    if (feeds.length === 0) {
      console.error(colors.red("error"), "feeds empty, nothing to fetch");
      return 1;
    }

    if (!input) {
      await fetchAllFeedSources(feeds, store);
      await store.saveFeeds(feeds);
      console.log(
        colors.cyan("info"),
        `fetched and saved metadata for feed sources`,
      );
      return 0;
    }

    const results = await fetchSingleFeed(input, feeds, store);

    if (results) {
      await store.saveFeeds(feeds);
      console.log(
        colors.green("ok"),
        `saved feed items for ${results.url.hostname}`,
      );
    }

    return 0;
  },
};

async function updateFeedSource(
  feeds: FeedData[],
  store: KvStorage | FsStorage,
) {
  const updated: FeedData[] = [];
  for (const feed of feeds) {
    const url = new URL(feed.url);
    console.log(
      colors.cyan("info"),
      `fetching and updating feed source metadata for ${url.hostname}`,
    );
    const metadata = await fetchFeedMetadata(url);
    updated.push({
      id: feed.id,
      url: feed.url,
      format: metadata.format,
      fetch_timestamp: metadata.fetch_timestamp,
      etag: metadata.etag,
    });
  }
  await store.saveFeeds(updated);
  console.log(colors.green("done"), `saved changes to store`);
}

const reader: Command = {
  name: "reader",
  description: "start http server for reading feeds",
  help: `Usage:
  feeds reader [--hostname <hostname>] [--port <port>]

Options:
  --hostname  Hostname for the HTTP server (default: 127.0.0.1).
  --port      Port for the HTTP server (default: 8000).

The hostname and port can also be set in the feeds configuration file.
Non-loopback hostnames require READER_USERNAME and READER_PASSWORD environment
variables for HTTP Basic authentication.`,
  async run(
    _input: Input,
    options: Options,
    _deps: Deps,
    config: Configuration,
    paths: Paths,
    _args: ParsedArguments,
    feeds: FeedData[],
    store: FsStorage | KvStorage,
  ): Promise<void | number> {
    if (options.help) {
      return printCommandHelp(reader);
    }
    await createServer(config, options, feeds, store, paths?.root);
  },
};

async function fetchLatestVersion(): Promise<string> {
  const url = new URL(`https://jsr.io/${pkg.name}/meta.json`);
  url.searchParams.set("_", Date.now().toString());
  const response = await globalThis.fetch(url, {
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

const upgrade: Command = {
  name: "upgrade",
  description: "upgrade cli to latest version",
  help: `Usage:
  feeds upgrade

Reinstall the latest published version of @stewpot/feeds from JSR.`,
  async run(
    _input: Input,
    options: Options,
    ..._rest: unknown[]
  ): Promise<number> {
    if (options.help) {
      return printCommandHelp(upgrade);
    }
    let latestVersion: string;
    try {
      latestVersion = await fetchLatestVersion();
    } catch (error) {
      console.error(
        colors.red("error"),
        "could not check the latest version:",
        error,
      );
      return 1;
    }

    const versionComparison = compareVersions(latestVersion, pkg.version);
    if (versionComparison < 0) {
      console.error(
        colors.red("error"),
        `JSR reports ${latestVersion} as latest, older than installed version ${pkg.version}; refusing to downgrade`,
      );
      return 1;
    }
    if (versionComparison === 0) {
      console.log(colors.cyan("info"), `${pkg.name} is already up to date`);
      return 0;
    }

    const controller = new AbortController();
    const signal = controller.signal;
    const args = createUpgradeArgs(pkg.name, latestVersion);
    const command = new Deno.Command(Deno.execPath(), {
      args,
      signal,
    });
    const info = await command.output();
    if (info.success) {
      console.log(
        "✅",
        colors.cyan(pkg.name),
        "was successfully upgraded to latest version",
      );
      return info.code;
    }
    console.log(
      colors.red("error"),
      "there was a problem upgrading to the latest version",
    );
    const output = new TextDecoder().decode(info.stderr).trim();
    if (output) console.error(output);
    return info.code || 1;
  },
};

/** The commands supported by the feeds CLI. */
export const COMMANDS: Command[] = [
  init,
  list,
  subscribe,
  unsubscribe,
  exportCommand,
  importCommand,
  fetch,
  reader,
  upgrade,
];

const parseArgsOptions: ParseOptions = {
  boolean: ["help", "force", "quiet", "silent"],
  default: {
    limit: null,
  },
  alias: {
    help: "h",
    force: "f",
  },
};

/** Dispatches CLI arguments to the matching feeds command. */
export default async function main(
  args: string[],
  config: Configuration,
  store: FsStorage | KvStorage,
  paths: Paths,
): Promise<number | void> {
  const parsedArgs = parseArgs(args, parseArgsOptions);
  const { input, options } = handleArgs(parsedArgs);
  const feeds = await store.loadFeeds();
  const deps: Deps = {
    feeds,
    store,
    paths,
    config,
    args: parsedArgs,
  };

  const [command] = input;
  switch (command) {
    case "init":
      return await init.run(input, options, deps);
    case "list":
      return await list.run(input, options, deps, feeds, store);
    case "subscribe":
      return await subscribe.run(
        input,
        options,
        deps,
        parsedArgs,
        feeds,
        store,
      );
    case "unsubscribe":
      return await unsubscribe.run(
        input,
        options,
        deps,
        parsedArgs,
        feeds,
        store,
      );
    case "export":
      return await exportCommand.run(
        input,
        options,
        deps,
        parsedArgs,
        feeds,
      );
    case "import":
      return await importCommand.run(
        input,
        options,
        deps,
        parsedArgs,
        feeds,
        store,
      );
    case "fetch":
      return await fetch.run(input, options, deps, feeds, store);
    case "reader":
      return await reader.run(
        input,
        options,
        deps,
        config,
        paths,
        parsedArgs,
        feeds,
        store,
      );
    case "upgrade":
      return await upgrade.run(input, options, deps);
    case "--help":
    case "-h":
    case undefined:
      return printHelp();
    default:
      throw new CommandError(`unknown command: ${command}`);
  }
}

const printHeader = () => `${colors.cyan(pkg.name)} - v${pkg.version}`;

function printHelp() {
  console.log(`
${printHeader()}

${colors.green("Description")}:
  Small CLI program for managing & consuming feeds of different kinds (RSS/Atom/JSON).

${colors.green("Usage")}:
  Run directly from JSR:
    $ deno -RWNE jsr:${pkg.name}/cli <command>

  When installed on system:
    $ feeds <command>

${colors.green("Commands")}:
  ${colors.yellow(init.name)}             - ${init.description}
  ${colors.yellow(list.name)}             - ${list.description}
  ${colors.yellow(subscribe.name)}        - ${subscribe.description}
  ${colors.yellow(unsubscribe.name)}      - ${unsubscribe.description}
  ${colors.yellow(exportCommand.name)}           - ${exportCommand.description}
  ${colors.yellow(importCommand.name)}           - ${importCommand.description}
  ${colors.yellow(fetch.name)}          - ${fetch.description}
  ${colors.yellow(reader.name)}           - ${reader.description}
  ${colors.yellow(upgrade.name)}          - ${upgrade.description}
  `);
  return 0;
}

function printCommandHelp(command: Command): number {
  console.log(`
${printHeader()}

${colors.green("Description")}:
  ${command.description}

${command.help}
  `);
  return 0;
}

async function bootstrap() {
  try {
    const paths = await resolvePaths();
    if (!paths) throw new Error("Failed to resolve paths!");
    const config = await loadConfig(paths.config);
    const store = await createStorage(config?.storage, paths);
    const code = await main(Deno.args, config, store, paths);
    if (typeof code === "number") Deno.exit(code);
  } catch (error) {
    if (error instanceof CommandError) {
      console.error(colors.red("error"), error.message);
      Deno.exit(error.exitCode);
    }
    throw error;
  }
}

if (import.meta.main) {
  bootstrap();
}
