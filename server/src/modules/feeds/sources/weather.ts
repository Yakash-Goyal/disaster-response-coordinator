import { env } from '../../../config/env';
import { PLACES, type PlaceKey } from '../../../data/chennaiPlaces';
import { queueReport } from '../../reports/reports.service';
import { requestSignal, USER_AGENT, type PollContext, type SourceDefinition } from '../crawler';

/**
 * WEATHER / HAZARD FEED (SRS 4.1), from Open-Meteo (free, no key for
 * non-commercial use: under 600 calls a minute and 10,000 a day).
 *
 * Every WEATHER_POLL_MINUTES one request asks for the hourly rain and wind
 * gusts of several Chennai localities at once. If the rain in the last hour
 * reaches WEATHER_RAIN_MM_PER_HOUR, or gusts reach WEATHER_GUST_KMH, a
 * weather alert is put in the report queue like any other report. The same
 * alert (place + kind + hour) is never queued twice.
 *
 * Note: these are Open-Meteo's model values for the current hour, not
 * measurements from a rain gauge.
 */

/** Localities spread across the city, so heavy rain anywhere is noticed. */
const WATCHED: PlaceKey[] = [
  'egmore', 'royapuram', 'annaNagar', 'velachery', 'adyar', 'porur', 'tambaram', 'sholinganallur',
];

async function poll(context: PollContext) {
  const points = WATCHED.map((key) => PLACES[key]);
  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat).join(','),
    longitude: points.map((p) => p.lng).join(','),
    hourly: 'precipitation,wind_gusts_10m', // mm in the preceding hour, km/h maximum of the preceding hour
    forecast_days: '1',
    timezone: 'Asia/Kolkata',
  });
  const response = await fetch(`${env.OPEN_METEO_URL}/v1/forecast?${params}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: requestSignal(context.signal, 15_000),
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Open-Meteo responded ${response.status}${body?.reason ? `: ${body.reason}` : ''}`);
  const results: any[] = Array.isArray(body) ? body : [body]; // several points come back as a list

  for (const [index, result] of results.entries()) {
    const key = WATCHED[index];
    const place = PLACES[key];
    // The hour we want, written the way Open-Meteo writes local times: "2026-11-29T16:00".
    const hour = new Date(Date.now() + result.utc_offset_seconds * 1000).toISOString().slice(0, 13) + ':00';
    const i = result.hourly?.time?.indexOf(hour) ?? -1;
    if (i < 0) continue;
    const rain: number | null = result.hourly.precipitation[i];
    const gust: number | null = result.hourly.wind_gusts_10m[i];

    const alerts: { kind: string; text: string }[] = [];
    if (rain != null && rain >= env.WEATHER_RAIN_MM_PER_HOUR) {
      alerts.push({
        kind: 'rain',
        text: `Weather alert (Open-Meteo): heavy rain at ${place.name}, ${rain} mm in the last hour. Flooding and waterlogging are likely.`,
      });
    }
    if (gust != null && gust >= env.WEATHER_GUST_KMH) {
      alerts.push({
        kind: 'wind',
        text: `Weather alert (Open-Meteo): strong wind gusts of ${gust} km/h at ${place.name}. Uprooted trees and power cuts are likely.`,
      });
    }

    for (const alert of alerts) {
      const id = await queueReport({
        source: 'weather_api',
        platform: 'open_meteo',
        externalId: `${key}:${alert.kind}:${hour}`, // one alert per place, kind and hour
        url: 'https://open-meteo.com/',
        text: alert.text,
        lat: place.lat,
        lng: place.lng,
        address: `${place.name}, Chennai`,
        reporter: 'Open-Meteo',
      });
      if (id) context.queued();
    }
  }
}

export function weatherSource(): SourceDefinition {
  return {
    key: 'weather',
    label: 'Weather alerts',
    configured: true,
    setupHint: '',
    detail: `Rain over ${env.WEATHER_RAIN_MM_PER_HOUR} mm/h or gusts over ${env.WEATHER_GUST_KMH} km/h at ${WATCHED.length} places (Open-Meteo)`,
    intervalMs: env.WEATHER_POLL_MINUTES * 60_000,
    pollOnce: poll,
  };
}
