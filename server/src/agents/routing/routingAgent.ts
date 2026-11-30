import { env } from '../../config/env';
import { straightLineMeters, type LatLng } from '../../utils/geo';
import { logger } from '../../utils/logger';

/**
 * ROUTING AGENT (SRS 4.6): real road distances and travel times from OSRM
 * (Open Source Routing Machine), which works on OpenStreetMap road data.
 *
 * If OSRM cannot be reached, we fall back to a rough estimate (straight line
 * x 1.4 for road bends, at 25 km/h average city speed) and label it as an
 * estimate everywhere, so nobody mistakes it for a real road ETA.
 */

const ROAD_FACTOR = 1.4; // roads are ~40% longer than the straight line in a city
const FALLBACK_SPEED_MPS = 25_000 / 3600; // 25 km/h in metres per second
const REQUEST_TIMEOUT_MS = 8_000;

export interface Eta {
  durationSeconds: number;
  distanceMeters: number;
  source: 'osrm' | 'estimate';
}

export interface Route extends Eta {
  /** The path as [lat, lng] points, ready to draw on the map. */
  path: [number, number][];
}

function estimate(from: LatLng, to: LatLng): Eta {
  const distanceMeters = straightLineMeters(from, to) * ROAD_FACTOR;
  return { distanceMeters, durationSeconds: distanceMeters / FALLBACK_SPEED_MPS, source: 'estimate' };
}

/** OSRM wants "lng,lat" pairs separated by ";" */
const toOsrm = (points: LatLng[]) => points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

async function callOsrm(path: string): Promise<any> {
  const response = await fetch(`${env.OSRM_URL}${path}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { 'User-Agent': 'DRRC-student-project/1.0' },
  });
  if (!response.ok) throw new Error(`OSRM responded ${response.status}`);
  const body: any = await response.json();
  if (body.code !== 'Ok') throw new Error(`OSRM error: ${body.code} ${body.message ?? ''}`);
  return body;
}

/**
 * Travel time from many starting points to one destination in a single
 * request (OSRM "table" service). Used by the Dispatch Agent to compare
 * candidate units.
 */
export async function getEtasTo(origins: LatLng[], destination: LatLng): Promise<Eta[]> {
  if (origins.length === 0) return [];
  try {
    const sources = origins.map((_, i) => i).join(';');
    const body = await callOsrm(
      `/table/v1/driving/${toOsrm([...origins, destination])}` +
        `?sources=${sources}&destinations=${origins.length}&annotations=duration,distance`,
    );
    return origins.map((origin, i) => {
      const duration = body.durations?.[i]?.[0];
      const distance = body.distances?.[i]?.[0];
      // null means OSRM found no road connection for this pair
      if (duration == null || distance == null) return estimate(origin, destination);
      return { durationSeconds: duration, distanceMeters: distance, source: 'osrm' as const };
    });
  } catch (error) {
    logger.warn(`OSRM table request failed, using estimates: ${(error as Error).message}`);
    return origins.map((origin) => estimate(origin, destination));
  }
}

/**
 * The fastest road route plus up to `alternatives` other routes (OSRM's
 * `alternatives=n`; OSRM does not guarantee it finds any). Used for
 * re-routing around a reported road blockage. Returns [] if OSRM fails.
 */
export async function getRouteOptions(from: LatLng, to: LatLng, alternatives: number): Promise<Route[]> {
  try {
    const body = await callOsrm(
      `/route/v1/driving/${toOsrm([from, to])}?overview=full&geometries=geojson&alternatives=${alternatives}`,
    );
    return body.routes.map((route: any) => ({
      durationSeconds: route.duration,
      distanceMeters: route.distance,
      source: 'osrm' as const,
      path: route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng]),
    }));
  } catch (error) {
    logger.warn(`OSRM alternative routes request failed: ${(error as Error).message}`);
    return [];
  }
}

/**
 * Best visiting order for several stops, starting from `start` (OSRM "trip"
 * service, a travelling-salesman approximation). OSRM only supports an
 * open-ended trip when it may end at the last point, so we ask for a round
 * trip that starts at the truck (roundtrip=true, source=first) and simply
 * ignore the way back. Returns the stop indexes in visiting order, or the
 * original order if OSRM cannot be reached.
 */
export async function getTripOrder(start: LatLng, stops: LatLng[]): Promise<number[]> {
  const original = stops.map((_, i) => i);
  if (stops.length < 2) return original;
  try {
    const body = await callOsrm(
      `/trip/v1/driving/${toOsrm([start, ...stops])}?roundtrip=true&source=first&overview=false`,
    );
    // waypoints are in input order; waypoint_index is each point's position in the trip.
    return body.waypoints
      .slice(1)
      .map((waypoint: any, i: number) => ({ stop: i, position: waypoint.waypoint_index as number }))
      .sort((a: { position: number }, b: { position: number }) => a.position - b.position)
      .map((entry: { stop: number }) => entry.stop);
  } catch (error) {
    logger.warn(`OSRM trip request failed, keeping the order the stops were added: ${(error as Error).message}`);
    return original;
  }
}

/** Full road route between two points, including the path to draw on the map. */
export async function getRoute(from: LatLng, to: LatLng): Promise<Route> {
  try {
    const body = await callOsrm(`/route/v1/driving/${toOsrm([from, to])}?overview=full&geometries=geojson`);
    const route = body.routes[0];
    return {
      durationSeconds: route.duration,
      distanceMeters: route.distance,
      source: 'osrm',
      // GeoJSON uses [lng, lat]; Leaflet wants [lat, lng]
      path: route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng]),
    };
  } catch (error) {
    logger.warn(`OSRM route request failed, using a straight line: ${(error as Error).message}`);
    return { ...estimate(from, to), path: [[from.lat, from.lng], [to.lat, to.lng]] };
  }
}
