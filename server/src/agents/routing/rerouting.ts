import { distanceToPathMeters, straightLineMeters, type LatLng } from '../../utils/geo';
import type { Route } from './routingAgent';

/**
 * RE-ROUTING RULE (SRS 4.6), kept separate from the network calls so it is
 * easy to test.
 *
 * A route is "clear" when it stays more than `clearance` metres from every
 * reported road blockage. Blockages right at the start or the destination
 * are ignored: the unit has to go there anyway, so no route avoids them.
 *
 * Given OSRM's options (fastest first), we use the fastest clear one.
 * If none is clear, the fastest is kept and `blocked` is true, so the
 * commander can be alerted.
 */
export function chooseClearRoute(
  options: Route[],
  blockages: LatLng[],
  from: LatLng,
  to: LatLng,
  clearance: number,
): { route: Route; blocked: boolean } {
  const relevant = blockages.filter(
    (b) => straightLineMeters(b, from) > clearance && straightLineMeters(b, to) > clearance,
  );
  if (relevant.length === 0) return { route: options[0], blocked: false };

  const isClear = (route: Route) => relevant.every((b) => distanceToPathMeters(b, route.path) > clearance);
  const clear = options.find(isClear);
  return clear ? { route: clear, blocked: false } : { route: options[0], blocked: true };
}

/** True if this blockage matters for a trip: near the road ahead, but not at its start or end. */
export function blockageAffectsTrip(
  blockage: LatLng,
  remainingPath: [number, number][],
  from: LatLng,
  to: LatLng,
  clearance: number,
): boolean {
  if (straightLineMeters(blockage, from) <= clearance || straightLineMeters(blockage, to) <= clearance) return false;
  return distanceToPathMeters(blockage, remainingPath) <= clearance;
}
