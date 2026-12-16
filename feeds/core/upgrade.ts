/**
 * Self-upgrade for the reader web app. The upgrade installs the newest
 * version with `deno install -g -f` as a short child process. What happens
 * next depends on how the reader was started:
 *
 * - `service`: a service manager (systemd) runs it, so the reader exits after
 *   installing and the service manager starts the new version.
 * - `manual`: started by hand in a terminal. The running reader keeps serving
 *   the old version and asks the person to restart it. It never starts a
 *   replacement itself.
 * - `development`: running from a local checkout. Upgrading is off.
 *
 * @module
 */
import {
  compareVersions,
  createUpgradeArgs,
  fetchLatestVersion,
} from "../cli/upgrade.ts";

/** How the reader was started; decides what happens after an upgrade. */
export type LaunchMode = "service" | "manual" | "development";

/** What the reader knows about upgrades, as sent to the settings page. */
export interface UpgradeStatus {
  mode: LaunchMode;
  /** the running version */
  current: string;
  /** latest version on JSR, once checked */
  latest?: string;
  /** when JSR was last asked, ISO 8601 */
  checkedAt?: string;
  /** whether `latest` is newer than `current` */
  available: boolean;
  /** version installed by an upgrade from this reader, awaiting a restart */
  installed?: string;
  /** an upgrade is running */
  busy: boolean;
  /** why the last check or upgrade failed */
  error?: string;
}

/** An upgrade request the reader can't carry out, with an HTTP status. */
export class UpgradeError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "UpgradeError";
  }
}

/** Result of the install command. */
export interface InstallResult {
  success: boolean;
  stderr: string;
}

/** Options for {@linkcode ReaderUpgrader}. */
export interface ReaderUpgraderOptions {
  name: string;
  version: string;
  mode: LaunchMode;
  /** asks JSR for the latest version */
  fetchLatest?: (name: string) => Promise<string>;
  /** runs `deno` with the given arguments */
  run?: (args: string[]) => Promise<InstallResult>;
  /** called after a successful install, e.g. to exit as a service */
  onInstalled?: (version: string) => void;
  /** how long a check stays fresh, in milliseconds */
  maxAge?: number;
}

const runDeno = async (args: string[]): Promise<InstallResult> => {
  const output = await new Deno.Command(Deno.execPath(), {
    args,
    stdout: "null",
    stderr: "piped",
  }).output();
  return {
    success: output.success,
    stderr: new TextDecoder().decode(output.stderr).trim(),
  };
};

/**
 * Decides the launch mode. `development` when running from a checkout;
 * `service` under systemd (it sets INVOCATION_ID) or when STEWPOT_SERVICE=1
 * says another service manager restarts the reader; otherwise `manual`.
 */
export function detectLaunchMode(
  development: boolean,
  env: (name: string) => string | undefined = safeEnv,
): LaunchMode {
  if (development) return "development";
  if (env("STEWPOT_SERVICE") === "1" || env("INVOCATION_ID")) return "service";
  return "manual";
}

function safeEnv(name: string): string | undefined {
  try {
    return Deno.env.get(name);
  } catch {
    return undefined;
  }
}

/** Checks for and installs reader upgrades; one install at a time. */
export class ReaderUpgrader {
  #options: Required<Omit<ReaderUpgraderOptions, "onInstalled">> & {
    onInstalled?: (version: string) => void;
  };
  #latest?: string;
  #checkedAt?: Date;
  #installed?: string;
  #busy = false;
  #error?: string;

  constructor(options: ReaderUpgraderOptions) {
    this.#options = {
      fetchLatest: (name) => fetchLatestVersion(name),
      run: runDeno,
      maxAge: 10 * 60 * 1000,
      ...options,
    };
  }

  /** Current status, without asking JSR. */
  status(): UpgradeStatus {
    const { mode, version } = this.#options;
    return {
      mode,
      current: version,
      latest: this.#latest,
      checkedAt: this.#checkedAt?.toISOString(),
      available: this.#isNewer(this.#latest),
      installed: this.#installed,
      busy: this.#busy,
      error: this.#error,
    };
  }

  #isNewer(version: string | undefined): boolean {
    if (!version) return false;
    try {
      return compareVersions(version, this.#options.version) > 0 &&
        (!this.#installed || compareVersions(version, this.#installed) > 0);
    } catch {
      return false;
    }
  }

  /** Asks JSR for the latest version, unless a recent answer is known. */
  async check(force = false): Promise<UpgradeStatus> {
    if (this.#options.mode === "development") return this.status();
    const fresh = this.#checkedAt &&
      Date.now() - this.#checkedAt.getTime() < this.#options.maxAge;
    if (force || !fresh) {
      try {
        this.#latest = await this.#options.fetchLatest(this.#options.name);
        this.#checkedAt = new Date();
        this.#error = undefined;
      } catch (error) {
        this.#error = `Couldn't check for updates: ${
          error instanceof Error ? error.message : String(error)
        }`;
      }
    }
    return this.status();
  }

  /** Installs the latest version. Throws {@linkcode UpgradeError}. */
  async install(): Promise<UpgradeStatus> {
    if (this.#options.mode === "development") {
      throw new UpgradeError(
        "Upgrades are off for development builds: pull and restart instead",
        409,
      );
    }
    if (this.#busy) {
      throw new UpgradeError("An upgrade is already running", 409);
    }
    this.#busy = true;
    try {
      const status = await this.check(true);
      if (!status.latest) {
        throw new UpgradeError(status.error ?? "Couldn't check JSR", 502);
      }
      if (!status.available) {
        throw new UpgradeError("Already on the latest version", 409);
      }
      const version = status.latest;
      let result: InstallResult;
      try {
        result = await this.#options.run(
          createUpgradeArgs(this.#options.name, version),
        );
      } catch (error) {
        const reason = error instanceof Deno.errors.NotCapable ||
            error instanceof Deno.errors.PermissionDenied
          ? "the reader needs --allow-run to upgrade itself"
          : error instanceof Error
          ? error.message
          : String(error);
        throw new UpgradeError(`Couldn't run deno install: ${reason}`, 500);
      }
      if (!result.success) {
        const detail = result.stderr.split("\n").filter(Boolean).at(-1);
        throw new UpgradeError(
          `deno install failed${detail ? `: ${detail}` : ""}`,
          500,
        );
      }
      this.#installed = version;
      this.#error = undefined;
      this.#options.onInstalled?.(version);
      return this.status();
    } catch (error) {
      if (error instanceof UpgradeError) this.#error = error.message;
      throw error;
    } finally {
      this.#busy = false;
    }
  }
}
