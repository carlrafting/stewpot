import type { ReaderLocale } from "./i18n.ts";

/** Outcome of a feed fetch during the current reader session. */
export interface FetchState {
  /** Fetch result. */
  status: "updated" | "not-modified" | "failed";
  /** Time of the fetch. */
  at: Date;
}

/** Feed information needed by the reader. */
export interface ReaderFeed {
  /** Feed identifier. */
  id: string;
  /** Feed URL. */
  url: string;
  /** Feed format. */
  format: string;
  /** Most recent fetch timestamp. */
  fetch_timestamp?: string;
}

/** Feed item information needed by the reader. */
export interface ReaderItem {
  /** Item identifier. */
  id: string;
  /** Feed identifier. */
  feed: string;
  /** Item title. */
  title: string | null;
  /** Item URL. */
  url: string | undefined;
  /** Publication date. */
  published?: string;
  /** Update date. */
  updated?: string | null;
  /** Item summary. */
  summary?: string | null;
  /** Item content. */
  content: string | null;
  /** Content format. */
  content_format?: "html" | "text";
}

/** Storage operations used by the reader. */
export interface ReaderStorage<F extends ReaderFeed> {
  /** Load items for a feed. */
  loadItems(id: string): Promise<ReaderItem[]>;
  /** Persist feed metadata. */
  saveFeeds(feeds: F[]): Promise<void>;
}

/** Context supplied to the host's feed action handler. */
export interface ReaderActionContext<F extends ReaderFeed> {
  /** Last fetch status per feed. */
  fetchStates: Map<string, FetchState>;
  /** Fetch one feed and update its status. */
  runFetch(feed: F): Promise<"updated" | "not-modified" | "failed">;
  /** Render cards for selected feeds. */
  renderCards(
    only?: F[],
    locale?: ReaderLocale,
    timeZone?: string,
  ): Promise<string>;
}

/** Feed operations provided by the host. */
export interface ReaderOperations<F extends ReaderFeed> {
  /** Fetch one feed. */
  fetchFeed(feed: F): Promise<"updated" | "not-modified" | "failed">;
  /** Handle feed mutation routes, or return undefined for other routes. */
  handleAction(
    request: Request,
    url: URL,
    context: ReaderActionContext<F>,
  ): Promise<Response | undefined>;
  /** Export subscriptions. */
  exportOpml(): string;
  /** Import subscriptions. */
  importOpml(xml: string): Promise<{ added: F[]; skipped: unknown[] }>;
  /** Identify a host upgrade error. */
  upgradeError(error: unknown): { status: number; message: string } | undefined;
}

/** Branding shown by the reader. */
export interface ReaderBranding {
  /** Application name. */
  name: string;
  /** Application version. */
  version: string;
}

/** Upgrade operations supplied by the host. */
export interface ReaderUpgrader {
  /** Current upgrade status. */
  status(): object;
  /** Check for an upgrade. */
  check(force?: boolean): Promise<object>;
  /** Install an upgrade. */
  install(): Promise<object>;
}
