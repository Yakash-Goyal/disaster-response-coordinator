import { getRoute, getRouteOptions, type Route } from '../../agents/routing/routingAgent';
import { env } from '../../config/env';
import { query } from '../../db/pool';
import { broadcast, sendToUser } from '../../realtime/socket';
import { blockageAffectsTrip, chooseClearRoute } from '../../agents/routing/rerouting';
import { straightLineMeters, type LatLng } from '../../utils/geo';
import { logger } from '../../utils/logger';
import { logAudit } from '../audit/audit.service';
import { notifyControlRoom, notifyUser } from '../notifications/notify';

/**
 * VEHICLE SIMULATION (SRS 4.10)
 *
 * When a unit is sent, it drives along its OSRM road route on the map,
 * SIM_SPEED_FACTOR times faster than the real travel time so a demo can be
 * watched. Every second its position is saved and pushed live ("unit:moved").
 * When it reaches the incident it stops and the control room is told; a
 * person (commander or the unit's responder) still confirms "Arrived".
 *
 * LIVE RE-ROUTING (SRS 4.6): OSRM cannot be told to avoid a point, so when a
 * road blockage is reported near a unit's remaining route we ask OSRM for up
 * to 3 alternative routes and switch to one that stays REROUTE_CLEARANCE_METERS
 * away from every blockage. If none does, the commander is alerted.
 *
 * Trips live in memory (one server). After a restart, units that are on
 * their way continue from their last saved position.
 */

const TICK_MS = 1000;
const ALTERNATIVES = 3;

interface Trip {
  resourceId: number;
  code: string;
  incidentId: number;
  destination: LatLng;
  path: [number, number][];
  cumulative: number[]; // distance from the start of the path to each point, in metres
  total: number;
  speed: number; // metres per second on the map (real road speed x SIM_SPEED_FACTOR)
  startedAt: number;
}

const trips = new Map<number, Trip>();
let timer: NodeJS.Timeout | null = null;

function buildTrip(resourceId: number, code: string, incidentId: number, destination: LatLng, route: Route): Trip {
  const cumulative = [0];
  for (let i = 1; i < route.path.length; i += 1) {
    const [lat1, lng1] = route.path[i - 1];
    const [lat2, lng2] = route.path[i];
    cumulative.push(cumulative[i - 1] + straightLineMeters({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 }));
  }
  const total = cumulative[cumulative.length - 1];
  const realSpeed = route.durationSeconds > 0 ? route.distanceMeters / route.durationSeconds : 25_000 / 3600;
  return {
    resourceId,
    code,
    incidentId,
    destination,
    path: route.path,
    cumulative,
    total,
    speed: realSpeed * env.SIM_SPEED_FACTOR,
    startedAt: Date.now(),
  };
}

/** Position after travelling `distance` metres along the path. */
function pointAt(trip: Trip, distance: number): LatLng {
  if (distance >= trip.total) {
    const [lat, lng] = trip.path[trip.path.length - 1];
    return { lat, lng };
  }
  let i = 1;
  while (i < trip.cumulative.length - 1 && trip.cumulative[i] < distance) i += 1;
  const segment = trip.cumulative[i] - trip.cumulative[i - 1];
  const t = segment > 0 ? (distance - trip.cumulative[i - 1]) / segment : 0;
  const [lat1, lng1] = trip.path[i - 1];
  const [lat2, lng2] = trip.path[i];
  return { lat: lat1 + (lat2 - lat1) * t, lng: lng1 + (lng2 - lng1) * t };
}

function travelled(trip: Trip): number {
  return Math.min(trip.total, ((Date.now() - trip.startedAt) / 1000) * trip.speed);
}

/** The part of the route still ahead of the unit, starting at its current position. */
function remainingPath(trip: Trip): [number, number][] {
  const done = travelled(trip);
  const here = pointAt(trip, done);
  const ahead = trip.path.filter((_, i) => trip.cumulative[i] > done);
  return [[here.lat, here.lng], ...ahead];
}

/** Active road blockages (reported "Road blocked" incidents that are not resolved). */
async function activeBlockages(): Promise<(LatLng & { id: number })[]> {
  return query(
    `SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
       FROM incidents WHERE type = 'road_blockage' AND status <> 'resolved'`,
  );
}

/**
 * The route to use from `from` to `to`: the fastest one that keeps clear of
 * the reported blockages (see chooseClearRoute). `blocked` is true when none does.
 */
async function chooseRoute(from: LatLng, to: LatLng): Promise<{ route: Route; blocked: boolean }> {
  const options = await getRouteOptions(from, to, ALTERNATIVES);
  if (options.length === 0) return { route: await getRoute(from, to), blocked: false };
  return chooseClearRoute(options, await activeBlockages(), from, to, env.REROUTE_CLEARANCE_METERS);
}

async function crewOf(resourceId: number): Promise<number[]> {
  const rows = await query<{ id: number }>('SELECT id FROM users WHERE resource_id = $1 AND active', [resourceId]);
  return rows.map((r) => r.id);
}

function ensureTimer() {
  if (!timer) timer = setInterval(() => void tick(), TICK_MS);
}

/** Starts (or restarts) moving a unit towards the incident it is assigned to. */
export async function startTrip(resourceId: number, incidentId: number) {
  const [unit] = await query<{ code: string; status: string; assignedIncidentId: number | null; lat: number; lng: number }>(
    `SELECT code, status, assigned_incident_id AS "assignedIncidentId",
            ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
       FROM resources WHERE id = $1`,
    [resourceId],
  );
  if (!unit || unit.status !== 'en_route' || unit.assignedIncidentId !== incidentId) return;
  const [incident] = await query<LatLng>(
    'SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM incidents WHERE id = $1',
    [incidentId],
  );
  if (!incident) return;
  if (straightLineMeters(unit, incident) < 30) return; // already there

  const { route, blocked } = await chooseRoute(unit, incident);
  trips.set(resourceId, buildTrip(resourceId, unit.code, incidentId, incident, route));
  ensureTimer();
  if (blocked) await warnBlocked(trips.get(resourceId)!);
}

export function stopTrip(resourceId: number) {
  trips.delete(resourceId);
  if (trips.size === 0 && timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** The road still ahead of a moving unit, if it is driving to this incident (for the map). */
export function getActiveRoute(resourceId: number, incidentId: number): [number, number][] | null {
  const trip = trips.get(resourceId);
  return trip && trip.incidentId === incidentId ? remainingPath(trip) : null;
}

async function tick() {
  if (trips.size === 0) return;
  const moving = [...trips.values()].map((trip) => ({ trip, done: travelled(trip) }));
  const positions = moving.map(({ trip, done }) => ({ trip, done, point: pointAt(trip, done) }));

  // One query saves every moving unit's position.
  await query(
    `UPDATE resources r SET location = ST_MakePoint(v.lng, v.lat)::geography, updated_at = now()
       FROM (SELECT unnest($1::int[]) AS id, unnest($2::float8[]) AS lat, unnest($3::float8[]) AS lng) v
      WHERE r.id = v.id`,
    [positions.map((p) => p.trip.resourceId), positions.map((p) => p.point.lat), positions.map((p) => p.point.lng)],
  ).catch((error) => logger.warn(`Could not save unit positions: ${(error as Error).message}`));

  for (const { trip, done, point } of positions) {
    const remainingMeters = Math.round(trip.total - done);
    const payload = {
      resourceId: trip.resourceId,
      incidentId: trip.incidentId,
      lat: point.lat,
      lng: point.lng,
      remainingMeters,
      // Time left at real-world speed, which is what the ETA means.
      remainingSeconds: Math.round(remainingMeters / (trip.speed / env.SIM_SPEED_FACTOR)),
    };
    broadcast('unit:moved', payload);
    for (const userId of await crewOf(trip.resourceId)) sendToUser(userId, 'unit:moved', payload);

    if (done >= trip.total) {
      stopTrip(trip.resourceId);
      await reached(trip);
    }
  }
}

async function reached(trip: Trip) {
  await logAudit({
    actorType: 'system',
    actorName: 'Vehicle simulation',
    action: 'unit.reached',
    entityType: 'incident',
    entityId: trip.incidentId,
    summary: `${trip.code} reached the incident location (simulated GPS). Waiting for a person to confirm arrival.`,
  });
  const message = `${trip.code} has reached incident #${trip.incidentId}. Confirm with "Mark as arrived".`;
  notifyControlRoom({ level: 'info', title: 'Unit has reached the incident', message, incidentId: trip.incidentId });
  for (const userId of await crewOf(trip.resourceId)) {
    notifyUser(userId, { level: 'info', title: 'You have reached the incident', message: 'Press "Arrived" when you are on scene.', incidentId: trip.incidentId });
  }
}

async function warnBlocked(trip: Trip) {
  const message = `${trip.code}'s route to incident #${trip.incidentId} passes a reported road blockage and no clear alternative was found. Consider redirecting it.`;
  await logAudit({
    actorType: 'agent',
    actorName: 'Routing Agent',
    action: 'dispatch.route_blocked',
    entityType: 'incident',
    entityId: trip.incidentId,
    summary: message,
  });
  notifyControlRoom({ level: 'warning', title: 'Route passes a road blockage', message, incidentId: trip.incidentId });
}

/**
 * A road blockage was reported: every moving unit whose remaining route
 * passes near it gets a new route if one keeps clear of all blockages.
 */
export async function handleBlockage(blockageIncidentId: number) {
  const [blockage] = await query<LatLng & { status: string }>(
    'SELECT status, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM incidents WHERE id = $1',
    [blockageIncidentId],
  );
  if (!blockage || blockage.status === 'resolved') return;

  for (const trip of [...trips.values()]) {
    if (trip.incidentId === blockageIncidentId) continue; // the unit is going to clear this very blockage
    const here = pointAt(trip, travelled(trip));
    if (!blockageAffectsTrip(blockage, remainingPath(trip), here, trip.destination, env.REROUTE_CLEARANCE_METERS)) continue;

    const { route, blocked } = await chooseRoute(here, trip.destination);
    if (!trips.has(trip.resourceId)) continue; // arrived or stopped meanwhile
    if (blocked) {
      await warnBlocked(trip);
      continue;
    }
    trips.set(trip.resourceId, buildTrip(trip.resourceId, trip.code, trip.incidentId, trip.destination, route));
    const message = `${trip.code} was re-routed around the road blockage (incident #${blockageIncidentId}).`;
    await logAudit({
      actorType: 'agent',
      actorName: 'Routing Agent',
      action: 'dispatch.rerouted',
      entityType: 'incident',
      entityId: trip.incidentId,
      summary: `${message} New route: ${(route.distanceMeters / 1000).toFixed(1)} km.`,
    });
    notifyControlRoom({ level: 'info', title: 'Unit re-routed', message, incidentId: trip.incidentId });
    for (const userId of await crewOf(trip.resourceId)) {
      notifyUser(userId, { level: 'warning', title: 'New route', message: 'A road ahead is blocked. Your route has been changed.', incidentId: trip.incidentId });
      sendToUser(userId, 'task:updated', { resourceId: trip.resourceId });
    }
  }
}

/** After a server restart: units that were on their way continue from their saved position. */
export async function resumeTrips() {
  const moving = await query<{ id: number; incidentId: number }>(
    `SELECT id, assigned_incident_id AS "incidentId" FROM resources
      WHERE status = 'en_route' AND assigned_incident_id IS NOT NULL AND retired_at IS NULL`,
  );
  for (const unit of moving) await startTrip(unit.id, unit.incidentId);
  if (moving.length) logger.info(`Vehicle simulation: ${trips.size} unit(s) on their way.`);
}
