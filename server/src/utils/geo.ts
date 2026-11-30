export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * Straight-line ("as the crow flies") distance in metres between two points
 * (haversine formula). Only used as a fallback when the road routing engine
 * is unreachable; normal distance queries run inside PostGIS.
 */
export function straightLineMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000; // earth radius in metres
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Shortest distance in metres from a point to a path (a list of [lat, lng]
 * points joined by straight segments). Used to check whether a route passes
 * a reported road blockage. Over a few kilometres the earth is flat enough
 * to measure in a local x/y grid around the point.
 */
export function distanceToPathMeters(point: LatLng, path: [number, number][]): number {
  if (path.length === 0) return Infinity;
  const metresPerDegLat = 111_320;
  const metresPerDegLng = 111_320 * Math.cos((point.lat * Math.PI) / 180);
  const toXY = ([lat, lng]: [number, number]) => ({
    x: (lng - point.lng) * metresPerDegLng,
    y: (lat - point.lat) * metresPerDegLat,
  });

  let best = Infinity;
  for (let i = 0; i < path.length; i += 1) {
    const a = toXY(path[i]);
    const b = toXY(path[Math.min(i + 1, path.length - 1)]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    // Closest point of segment a-b to the origin (our point), clamped to the segment.
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
    best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
  }
  return best;
}

export function formatMinutes(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} min`;
}

export function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(1)} km`;
}
