import { PLACES, type PlaceKey } from '../../data/chennaiPlaces';
import { findPlaceInChennai } from '../../utils/nominatim';

/**
 * LOCATION FINDER (part of the Triage Agent)
 *
 * Social media posts almost never carry GPS coordinates, so the location has
 * to come from the words in the post. Two tools, cheapest first:
 *
 *   1. the place name the AI found (e.g. "Usman Road, T. Nagar") is looked up
 *      with Nominatim, restricted to the Chennai area;
 *   2. otherwise the text is searched for one of our known Chennai localities
 *      (data/chennaiPlaces.ts), which needs no internet at all.
 *
 * If both fail, nobody knows where it happened and a commander is asked to
 * pin it on the map.
 */

export interface FoundLocation {
  lat: number;
  lng: number;
  address: string;
  /** How it was found, shown in the audit log. */
  how: string;
}

/** Other spellings people use for some localities. */
const EXTRA_NAMES: Partial<Record<PlaceKey, string[]>> = {
  tNagar: ['t nagar', 'tnagar', 'thyagaraya nagar'],
  kkNagar: ['kk nagar', 'k k nagar'],
  annaNagar: ['annanagar'],
  ashokNagar: ['ashoknagar'],
  besantNagar: ['besantnagar'],
};

/** "T. Nagar, Chennai!" -> "t nagar chennai" */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Every name we can recognise, longest first, so "anna nagar" wins over a shorter name inside it.
const KNOWN_NAMES: { key: PlaceKey; name: string }[] = (Object.keys(PLACES) as PlaceKey[])
  .flatMap((key) => [normalise(PLACES[key].name), ...(EXTRA_NAMES[key] ?? [])].map((name) => ({ key, name })))
  .sort((a, b) => b.name.length - a.name.length);

/** The first known Chennai locality mentioned in the text, or null. */
export function findKnownLocality(text: string): PlaceKey | null {
  const padded = ` ${normalise(text)} `;
  let best: { key: PlaceKey; position: number } | null = null;
  for (const { key, name } of KNOWN_NAMES) {
    const position = padded.indexOf(` ${name} `);
    if (position !== -1 && (best === null || position < best.position)) best = { key, position };
  }
  return best?.key ?? null;
}

function fromKnownLocality(key: PlaceKey, how: string): FoundLocation {
  const place = PLACES[key];
  return { lat: place.lat, lng: place.lng, address: `${place.name}, Chennai`, how };
}

/**
 * Finds where a report happened from its text and the place name the AI
 * picked out (empty when the AI was not used). Returns null if unknown.
 */
export async function locateReport(text: string, aiLocality: string): Promise<FoundLocation | null> {
  const locality = aiLocality.trim();

  if (locality) {
    const place = await findPlaceInChennai(locality);
    if (place) return { lat: place.lat, lng: place.lng, address: place.label, how: `place name "${locality}" found on the map` };

    const known = findKnownLocality(locality);
    if (known) return fromKnownLocality(known, `place name "${locality}" matched the locality ${PLACES[known].name}`);
  }

  const known = findKnownLocality(text);
  if (known) return fromKnownLocality(known, `the text mentions ${PLACES[known].name}`);

  return null;
}
