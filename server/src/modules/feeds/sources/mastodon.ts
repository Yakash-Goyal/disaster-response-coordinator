import { env } from '../../../config/env';
import { htmlToText } from '../../../utils/text';
import { queueReport } from '../../reports/reports.service';
import {
  isFresh,
  readCursor,
  requestSignal,
  saveCursor,
  USER_AGENT,
  WaitError,
  type PollContext,
  type SourceDefinition,
} from '../crawler';

/**
 * MASTODON SOURCE
 *
 * Reads public hashtag timelines, which need no account:
 *   GET {instance}/api/v1/timelines/tag/{tag}?limit=40&min_id={last seen id}
 *
 * "min_id" returns only posts newer than the last one we saw, so each poll
 * downloads just the new posts. The rate limit (300 requests per 5 minutes
 * per IP on mastodon.social) is read from the X-RateLimit-* headers.
 */

const PAGE_SIZE = 40; // the API's maximum
const MAX_PAGES_PER_TAG = 5; // after a long pause, catch up at most 200 posts per tag per poll

/** Mastodon ids are numbers too big for JavaScript, so compare them as BigInt. */
function newerId(a: string | null, b: string): string {
  return a === null || BigInt(b) > BigInt(a) ? b : a;
}

async function pollTag(tag: string, context: PollContext): Promise<number | null> {
  const stateKey = `mastodon:${tag}`;
  const cursor = await readCursor(stateKey);
  let newest = cursor;
  let waitUntilReset: number | null = null;

  for (let page = 0; page < MAX_PAGES_PER_TAG; page += 1) {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (newest) params.set('min_id', newest);
    const response = await fetch(`${env.MASTODON_INSTANCE}/api/v1/timelines/tag/${encodeURIComponent(tag)}?${params}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: requestSignal(context.signal, 15_000),
    });

    const reset = Date.parse(response.headers.get('x-ratelimit-reset') ?? '');
    if (response.status === 429) {
      throw new WaitError('Mastodon rate limit reached', Number.isFinite(reset) ? Math.max(reset - Date.now(), 1000) : 60_000);
    }
    if (!response.ok) throw new Error(`Mastodon responded ${response.status} for #${tag}`);
    const remaining = Number(response.headers.get('x-ratelimit-remaining'));
    if (Number.isFinite(remaining) && remaining < 5 && Number.isFinite(reset)) waitUntilReset = reset - Date.now();

    const statuses = (await response.json()) as any[];
    for (const status of statuses) {
      newest = newerId(newest, status.id);
      const post = status.reblog ?? status; // a boost: use the original post
      const postedAt = new Date(post.created_at);
      if (!isFresh(postedAt)) {
        context.tooOld();
        continue;
      }
      const text = htmlToText([post.spoiler_text, post.content].filter(Boolean).join('\n'));
      if (!text) continue;
      const id = await queueReport({
        source: 'social_media',
        platform: 'mastodon',
        externalId: post.uri, // the same post seen through two hashtags is stored once
        url: post.url ?? post.uri,
        text,
        reporter: `@${post.account?.acct ?? 'unknown'}`,
        reportedAt: postedAt,
      });
      if (id) context.queued();
    }

    // First run: only the latest page (older posts would be out of date anyway).
    // Later runs: keep paging forward while full pages come back.
    if (!cursor || statuses.length < PAGE_SIZE || waitUntilReset !== null) break;
  }

  if (newest && newest !== cursor) await saveCursor(stateKey, newest);
  return waitUntilReset;
}

export function mastodonSource(): SourceDefinition {
  const tags = env.MASTODON_TAGS.map((tag) => tag.replace(/^#/, ''));
  const host = new URL(env.MASTODON_INSTANCE).host;
  return {
    key: 'mastodon',
    label: 'Mastodon',
    configured: tags.length > 0,
    setupHint: 'Add hashtags to MASTODON_TAGS in server/.env',
    detail: `${tags.map((t) => `#${t}`).join(', ')} on ${host}`,
    intervalMs: env.MASTODON_POLL_SECONDS * 1000,
    pollOnce: async (context) => {
      // One tag after another, so we never send a burst of requests.
      for (const tag of tags) {
        const waitMs = await pollTag(tag, context);
        if (waitMs !== null) throw new WaitError('Close to the Mastodon rate limit, pausing', Math.max(waitMs, 1000));
      }
    },
  };
}
