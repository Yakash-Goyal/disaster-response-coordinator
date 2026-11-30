import { env } from '../../../config/env';
import { queueReport } from '../../reports/reports.service';
import {
  isFresh,
  oldestAllowed,
  readCursor,
  requestSignal,
  saveCursor,
  USER_AGENT,
  type PollContext,
  type SourceDefinition,
} from '../crawler';

/**
 * BLUESKY SOURCE
 *
 * Post search (app.bsky.feed.searchPosts) needs a logged-in account; without
 * one the public server answers 403. So we:
 *   1. log in once with com.atproto.server.createSession (handle + app password)
 *      and keep the tokens in memory;
 *   2. search each query with sort=latest and since=<newest post seen>,
 *      so every poll only returns new posts;
 *   3. when the access token expires, renew it with
 *      com.atproto.server.refreshSession (logging in again if that fails).
 */

interface Session {
  accessJwt: string;
  refreshJwt: string;
}

let session: Session | null = null;

class XrpcError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

/** One call to the Bluesky server. Errors come back as { error, message }. */
async function xrpc(
  method: 'GET' | 'POST',
  nsid: string,
  options: { params?: URLSearchParams; body?: unknown; token?: string; signal: AbortSignal },
): Promise<any> {
  const query = options.params ? `?${options.params}` : '';
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${env.BLUESKY_SERVICE}/xrpc/${nsid}${query}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: requestSignal(options.signal, 15_000),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new XrpcError(response.status, data.error, `Bluesky ${nsid} failed: ${data.message ?? data.error ?? response.status}`);
  }
  return data;
}

async function logIn(signal: AbortSignal): Promise<Session> {
  const data = await xrpc('POST', 'com.atproto.server.createSession', {
    body: { identifier: env.BLUESKY_IDENTIFIER, password: env.BLUESKY_APP_PASSWORD },
    signal,
  });
  return { accessJwt: data.accessJwt, refreshJwt: data.refreshJwt };
}

async function renew(signal: AbortSignal): Promise<Session> {
  if (session) {
    try {
      const data = await xrpc('POST', 'com.atproto.server.refreshSession', { token: session.refreshJwt, signal });
      return { accessJwt: data.accessJwt, refreshJwt: data.refreshJwt };
    } catch {
      // refresh token no longer valid: log in again below
    }
  }
  return logIn(signal);
}

const isAuthProblem = (error: unknown) =>
  error instanceof XrpcError && (error.status === 401 || ['ExpiredToken', 'InvalidToken', 'AuthMissing'].includes(error.code ?? ''));

/** Search, renewing the login once if the token has expired. */
async function search(params: URLSearchParams, signal: AbortSignal): Promise<any> {
  session ??= await logIn(signal);
  try {
    return await xrpc('GET', 'app.bsky.feed.searchPosts', { params, token: session.accessJwt, signal });
  } catch (error) {
    if (!isAuthProblem(error)) throw error;
    session = await renew(signal);
    return xrpc('GET', 'app.bsky.feed.searchPosts', { params, token: session.accessJwt, signal });
  }
}

/** Web link of a post: at://did/app.bsky.feed.post/<rkey> -> https://bsky.app/profile/<handle>/post/<rkey> */
function webUrl(post: any): string {
  const rkey = String(post.uri).split('/').pop();
  return `https://bsky.app/profile/${post.author?.handle ?? post.author?.did}/post/${rkey}`;
}

async function pollQuery(q: string, context: PollContext) {
  const stateKey = `bluesky:${q}`;
  const cursor = await readCursor(stateKey);
  // Never ask for posts older than the age limit, even if the cursor is older.
  const oldest = oldestAllowed();
  const since = cursor && cursor > oldest ? cursor : oldest;

  const data = await search(new URLSearchParams({ q, sort: 'latest', since, limit: '50' }), context.signal);
  let newest = cursor;
  for (const post of data.posts ?? []) {
    if (!newest || post.indexedAt > newest) newest = post.indexedAt;
    const postedAt = new Date(post.record?.createdAt ?? post.indexedAt);
    if (!isFresh(postedAt)) {
      context.tooOld();
      continue;
    }
    const text = String(post.record?.text ?? '').trim();
    if (!text) continue;
    const id = await queueReport({
      source: 'social_media',
      platform: 'bluesky',
      externalId: post.uri,
      url: webUrl(post),
      text,
      reporter: `@${post.author?.handle ?? 'unknown'}`,
      reportedAt: postedAt,
    });
    if (id) context.queued();
  }
  if (newest && newest !== cursor) await saveCursor(stateKey, newest);
}

export function blueskySource(): SourceDefinition {
  const queries = env.BLUESKY_QUERIES;
  return {
    key: 'bluesky',
    label: 'Bluesky',
    configured: Boolean(env.BLUESKY_IDENTIFIER.trim() && env.BLUESKY_APP_PASSWORD.trim() && queries.length),
    setupHint: 'Add BLUESKY_IDENTIFIER and BLUESKY_APP_PASSWORD to server/.env',
    detail: queries.map((q) => `"${q}"`).join(', '),
    intervalMs: env.BLUESKY_POLL_SECONDS * 1000,
    pollOnce: async (context) => {
      for (const q of queries) await pollQuery(q, context);
    },
  };
}
