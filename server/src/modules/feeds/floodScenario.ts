import { PLACES } from '../../data/chennaiPlaces';
import { FLOOD_SCENARIO } from '../../data/floodScenario';
import { queueReport } from '../reports/reports.service';

/**
 * Puts the whole flood scenario into the report queue at once (SRS 9).
 * Nothing is processed here: the next batch handles all of it together.
 * Returns how many reports were queued.
 */
export async function queueFloodScenario(): Promise<number> {
  let queued = 0;
  for (const item of FLOOD_SCENARIO) {
    const place = item.place ? PLACES[item.place] : null;
    const id = await queueReport({
      source: 'social_media',
      platform: 'mock',
      text: item.text,
      lat: place ? place.lat + (item.dLat ?? 0) : null,
      lng: place ? place.lng + (item.dLng ?? 0) : null,
      address: place ? `${place.name}, Chennai` : null,
      reporter: item.handle,
    });
    if (id) queued += 1;
  }
  return queued;
}
