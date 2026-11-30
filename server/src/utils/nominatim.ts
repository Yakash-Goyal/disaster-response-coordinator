import { env } from '../config/env';
import { HttpError } from './httpError';

/**
 * OpenStreetMap Nominatim client (address <-> coordinates), shared by the
 * address search on the "Log a report" page and the batch processor, which
 * looks up place names found in social media posts.
 *
 * Nominatim's usage policy allows at most 1 request per second and asks for
 * an identifying User-Agent, so every lookup goes through one queue,
 * spaced at least 1.1 s apart, and repeated lookups come from a cache.
 */

/** Rough box around Greater Chennai (west, north, east, south). */
export const CHENNAI_VIEWBOX = '79.95,13.30,80.40,12.75';

const cache = new Map<string, unknown>();
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

/** Runs lookups strictly one after another, at least 1.1 s apart. */
export function nominatim(path: string): Promise<any> {
  if (cache.has(path)) return Promise.resolve(cache.get(path));
  const run = queue.then(() => fetchNominatim(path));
  queue = run.catch(() => undefined);
  return run;
}

async function fetchNominatim(path: string): Promise<any> {
  if (cache.has(path)) return cache.get(path);

  const wait = 1100 - (Date.now() - lastCall);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastCall = Date.now();

  const response = await fetch(`${env.NOMINATIM_URL}${path}`, {
    headers: { 'User-Agent': 'DRRC-student-project/1.0', 'Accept-Language': 'en' },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);

  if (!response?.ok) throw new HttpError(502, 'Address lookup is not available right now. Please pick the spot on the map.');
  const body = await response.json();
  if (cache.size > 500) cache.clear();
  cache.set(path, body);
  return body;
}

export interface Place {
  label: string;
  lat: number;
  lng: number;
}

/**
 * Finds a place name strictly inside the Chennai box (bounded=1), so a post
 * saying "Velachery" is never placed in another city. Returns null when
 * nothing is found or Nominatim cannot be reached.
 */
export async function findPlaceInChennai(name: string): Promise<Place | null> {
  const params = new URLSearchParams({
    q: `${name}, Chennai`,
    format: 'json',
    limit: '1',
    countrycodes: 'in',
    viewbox: CHENNAI_VIEWBOX,
    bounded: '1',
  });
  try {
    const [first] = (await nominatim(`/search?${params}`)) as any[];
    return first ? { label: first.display_name, lat: Number(first.lat), lng: Number(first.lon) } : null;
  } catch {
    return null;
  }
}
