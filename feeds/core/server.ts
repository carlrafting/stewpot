import { cyan, green } from "@std/fmt/colors";
import type { Options } from "@stewpot/cli";
import type { FeedData } from "./main.ts";
import type { FsStorage, KvStorage } from "./storage.ts";
import type { Configuration } from "./config.ts";
import app from "./reader.ts";
import type { ReaderAuth, ReaderInfo } from "./reader.ts";
import { detectLaunchMode, ReaderUpgrader } from "./upgrade.ts";
import denoConfig from "../deno.json" with { type: "json" };

export async function createServer(
  config: Configuration,
  options: Options,
  feeds: FeedData[],
  store: FsStorage | KvStorage,
  root?: string,
): Promise<void> {
  const optionHostname = typeof options?.hostname === "string"
    ? options.hostname
    : undefined;
  const hostname = resolveReaderHostname(
    optionHostname,
    config?.reader?.hostname,
  );
  const auth = resolveReaderAuth(
    hostname,
    Deno.env.get("READER_USERNAME"),
    Deno.env.get("READER_PASSWORD"),
  );
  const controller = new AbortController();
  const signal = controller.signal;
  const envPort = Deno.env.get("PORT");
  const configuredPort = envPort || (options.port ?? config?.reader?.port);
  const port = configuredPort === undefined ? 8000 : Number(configuredPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`invalid reader port: ${configuredPort}`);
  }
  const info: ReaderInfo = {
    address: hostname.includes(":")
      ? `[${hostname}]:${port}`
      : `${hostname}:${port}`,
    loopback: auth === undefined,
    auth: auth !== undefined,
    development: developmentSource(),
    storage: config?.storage?.type ?? "fs",
    root: root ? displayPath(root) : undefined,
  };
  let shutdown: () => Promise<void> = async () => {};
  const upgrader = new ReaderUpgrader({
    name: denoConfig.name,
    version: denoConfig.version,
    mode: detectLaunchMode(info.development !== undefined),
    onInstalled(version) {
      if (upgrader.status().mode === "service") {
        console.log(
          cyan("info"),
          `installed ${version}, exiting so the service manager restarts the reader`,
        );
        // Let the response reach the browser before going down. Exit
        // explicitly: the service manager restarts the reader either way.
        setTimeout(() => shutdown().finally(() => Deno.exit(0)), 500);
      } else {
        console.log(
          cyan("info"),
          `installed ${version}; stop the reader and run \`feeds reader\` again to switch`,
        );
      }
    },
  });
  const handler = await app(feeds, store, auth, info, upgrader);
  const serveOptions: Deno.ServeTcpOptions = {
    hostname,
    port,
    signal,
    onListen({ port, hostname }) {
      console.log(
        cyan("info"),
        `Serving reader at http://${hostname}:${port}`,
      );
      console.log(cyan("info"), "Press Ctrl+C to exit");
    },
  };
  // } as Deno.ServeTcpOptions;

  const server = Deno.serve(serveOptions, handler.fetch);
  shutdown = async () => {
    console.log(cyan("info"), "shutting down reader...");
    controller.abort();
    await server.shutdown();
  };

  Deno.addSignalListener("SIGINT", shutdown);
  Deno.addSignalListener("SIGTERM", shutdown);

  await server.finished;
  console.log(
    green("done"),
    "reader shutdown was finished successfully",
  );
}

export function resolveReaderHostname(
  optionHostname: string | undefined,
  configuredHostname: string | undefined,
): string {
  return optionHostname ?? configuredHostname ?? "127.0.0.1";
}

export function resolveReaderAuth(
  hostname: string,
  username: string | undefined,
  password: string | undefined,
): ReaderAuth | undefined {
  const normalizedHostname = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    normalizedHostname === "localhost" ||
    normalizedHostname === "127.0.0.1" ||
    normalizedHostname === "::1"
  ) {
    return undefined;
  }

  if (!username || !password) {
    throw new Error(
      "Non-loopback reader binding requires READER_USERNAME and READER_PASSWORD environment variables",
    );
  }
  return { username, password };
}

/** Shortens a path in the home folder to `~/…` for display. */
export function displayPath(path: string, home = homeDirectory()): string {
  if (
    home &&
    (path === home || path.startsWith(`${home}/`) ||
      path.startsWith(`${home}\\`))
  ) {
    return `~${path.slice(home.length)}`;
  }
  return path;
}

function homeDirectory(): string | undefined {
  try {
    return Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE");
  } catch {
    return undefined;
  }
}

/**
 * Tells a local checkout apart from an installed package. Installed from JSR,
 * the reader's modules load from https: URLs; run from a working copy, they
 * are file: URLs. Compiled binaries also use file: URLs, under a
 * `deno-compile-` folder, and count as installed.
 *
 * @returns where the reader runs from, or undefined when it is installed
 */
export function developmentSource(
  moduleUrl: string = import.meta.url,
  mainModule: string = safeMainModule() ?? moduleUrl,
): { from: string } | undefined {
  if (!moduleUrl.startsWith("file:") || moduleUrl.includes("deno-compile-")) {
    return undefined;
  }
  const from = mainModule.startsWith("file:")
    ? `file://${displayPath(new URL(mainModule).pathname)}`
    : mainModule;
  return { from };
}

function safeMainModule(): string | undefined {
  try {
    return Deno.mainModule;
  } catch {
    return undefined;
  }
}
