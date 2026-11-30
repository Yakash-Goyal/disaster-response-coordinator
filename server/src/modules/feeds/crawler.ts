import { env } from '../../config/env';
import { query } from '../../db/pool';
import { broadcast } from '../../realtime/socket';
import { logger } from '../../utils/logger';

/**
 * SOCIAL MEDIA CRAWLER (SRS 4.1)
 *
 * Collects posts from real platforms and only QUEUES them as reports; it
 * never classifies or geocodes anything (that happens in the batch).
 * This keeps every poll cheap and fast. Other ways it avoids wasted work:
 *
 *   - each source remembers where it stopped (a "cursor" in the
 *     crawler_state table), so it only asks for NEW posts, even after a
 *     server restart;
 *   - posts older than CRAWL_MAX_AGE_MINUTES are dropped before saving;
 *   - the same post is never stored twice (unique platform + post id);
 *   - polls never overlap (the next one is scheduled when the last ends);
 *   - after an error it waits longer each time (backoff), and it respects
 *     the platforms' rate limits.
 *
 * Sources live in ./sources. The commander turns the crawler on and off
 * from the dashboard; it is off when the server starts.
 */

export type SourceKey = 'mastodon' | 'bluesky' | 'telegram' | 'weather';
export type SourceState = 'off' | 'running' | 'error' | 'not_configured';

export interface SourceStatus {
  key: SourceKey;
  label: string;
  state: SourceState;
  /** What it watches, e.g. "#chennairains, #chennaifloods on mastodon.social". */
  detail: string;
  /** For a source that is not set up: which settings to fill in. */
  setupHint: string | null;
  lastCheckAt: string | null;
  lastError: string | null;
  /** Posts put in the queue since the server started. */
  postsQueued: number;
  /** Posts ignored because they were older than CRAWL_MAX_AGE_MINUTES. */
  postsTooOld: number;
}

export interface CrawlerStatus {
  running: boolean;
  maxAgeMinutes: number;
  sources: SourceStatus[];
}

/** Tells the loop how long to wait before the next poll (e.g. until a rate limit resets). */
export class WaitError extends Error {
  constructor(
    message: string,
    public readonly waitMs: number,
  ) {
    super(message);
  }
}

export interface PollContext {
  signal: AbortSignal;
  queued: (count?: number) => void;
  tooOld: (count?: number) => void;
  /** Updates the "what it watches" text, e.g. once the bot's name is known. */
  setDetail: (detail: string) => void;
}

export interface SourceDefinition {
  key: SourceKey;
  label: string;
  configured: boolean;
  setupHint: string;
  detail: string;
  /** Wait between polls. 0 = poll again straight away (Telegram long polling waits on the server side). */
  intervalMs: number;
  /** One poll. Throw on errors; throw WaitError to pause for a given time. */
  pollOnce: (context: PollContext) => Promise<void>;
}

const MAX_BACKOFF_MS = 10 * 60 * 1000;

/** A running source: its status plus the polling loop. */
class Source {
  status: SourceStatus;
  private timer: NodeJS.Timeout | null = null;
  private controller: AbortController | null = null;
  private failures = 0;

  constructor(private readonly definition: SourceDefinition) {
    this.status = {
      key: definition.key,
      label: definition.label,
      state: definition.configured ? 'off' : 'not_configured',
      detail: definition.detail,
      setupHint: definition.configured ? null : definition.setupHint,
      lastCheckAt: null,
      lastError: null,
      postsQueued: 0,
      postsTooOld: 0,
    };
  }

  start() {
    if (!this.definition.configured || this.controller) return;
    this.controller = new AbortController();
    this.failures = 0;
    this.status.state = 'running';
    this.status.lastError = null;
    this.schedule(0);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
    if (this.definition.configured) this.status.state = 'off';
  }

  private schedule(delayMs: number) {
    this.timer = setTimeout(() => void this.run(), delayMs);
  }

  private async run() {
    const controller = this.controller;
    if (!controller) return;
    let delay = this.definition.intervalMs;
    try {
      await this.definition.pollOnce({
        signal: controller.signal,
        queued: (count = 1) => void (this.status.postsQueued += count),
        tooOld: (count = 1) => void (this.status.postsTooOld += count),
        setDetail: (detail) => void (this.status.detail = detail),
      });
      this.failures = 0;
      this.status.state = 'running';
      this.status.lastError = null;
    } catch (error) {
      if (controller.signal.aborted) return; // stopped while polling: not an error
      this.failures += 1;
      const message = (error as Error).message ?? String(error);
      this.status.state = 'error';
      this.status.lastError = message;
      // Wait longer after each failure in a row: 2x, 4x, 8x... the normal interval (at least 10 s).
      const base = Math.max(this.definition.intervalMs, 10_000);
      delay = error instanceof WaitError ? error.waitMs : Math.min(base * 2 ** this.failures, MAX_BACKOFF_MS);
      logger.warn(`${this.definition.label} crawler: ${message} (next try in ${Math.round(delay / 1000)} s)`);
    }
    this.status.lastCheckAt = new Date().toISOString();
    publishCrawlerStatus();
    if (this.controller === controller) this.schedule(delay);
  }
}

let sources: Source[] = [];
let running = false;

/** Called once at startup with every source definition. */
export function registerSources(definitions: SourceDefinition[]) {
  sources = definitions.map((definition) => new Source(definition));
}

export function getCrawlerStatus(): CrawlerStatus {
  return { running, maxAgeMinutes: env.CRAWL_MAX_AGE_MINUTES, sources: sources.map((s) => ({ ...s.status })) };
}

export function publishCrawlerStatus() {
  broadcast('crawler:status', getCrawlerStatus());
}

export function startCrawler(): CrawlerStatus {
  running = true;
  for (const source of sources) source.start();
  publishCrawlerStatus();
  return getCrawlerStatus();
}

export function stopCrawler(): CrawlerStatus {
  running = false;
  for (const source of sources) source.stop();
  publishCrawlerStatus();
  return getCrawlerStatus();
}

// ---------------------------------------------------------------------
// Helpers shared by the sources
// ---------------------------------------------------------------------

/** Where a source stopped reading last time (null the first time). */
export async function readCursor(source: string): Promise<string | null> {
  const [row] = await query<{ cursor: string | null }>('SELECT cursor FROM crawler_state WHERE source = $1', [source]);
  return row?.cursor ?? null;
}

export async function saveCursor(source: string, cursor: string): Promise<void> {
  await query(
    `INSERT INTO crawler_state (source, cursor, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (source) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now()`,
    [source, cursor],
  );
}

/** True if a post is recent enough to still matter (CRAWL_MAX_AGE_MINUTES). */
export function isFresh(postedAt: Date): boolean {
  return Number.isFinite(postedAt.getTime()) && Date.now() - postedAt.getTime() <= env.CRAWL_MAX_AGE_MINUTES * 60_000;
}

/** The oldest time a post may have, as an ISO string. */
export function oldestAllowed(): string {
  return new Date(Date.now() - env.CRAWL_MAX_AGE_MINUTES * 60_000).toISOString();
}

export const USER_AGENT = 'DRRC-student-project/1.0';

/** Combines "the crawler was stopped" with a per-request timeout. */
export function requestSignal(signal: AbortSignal, timeoutMs: number): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
}
