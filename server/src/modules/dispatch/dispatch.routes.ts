import { Router } from 'express';
import { z } from 'zod';
import { getRoute } from '../../agents/routing/routingAgent';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { getIncident } from '../incidents/incidents.service';
import { getResource } from '../resources/resources.service';
import { getActiveRoute } from '../simulation/vehicleSim';
import {
  addTripStop,
  createRecommendation,
  decide,
  listDecisionsForIncident,
  listTrucksOnFoodTrips,
  redirectUnit,
} from './dispatch.service';

export const dispatchRouter = Router();

// Commanders make dispatch decisions; admins may look at them (read-only).
const commanderOnly = requireRole('commander');
const canView = requireRole('commander', 'admin');

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** POST /api/dispatch/incidents/:id/recommend  -> ask the Dispatch Agent for a unit */
dispatchRouter.post('/incidents/:id/recommend', commanderOnly, async (req, res) => {
  const { id } = validate(idParam, req.params);
  const decision = await createRecommendation(id);
  res.json({
    decision,
    message: decision ? null : 'No suitable unit is available right now. Try again when a unit is free.',
  });
});

/** GET /api/dispatch/incidents/:id/decisions  -> all recommendations for an incident, newest first */
dispatchRouter.get('/incidents/:id/decisions', canView, async (req, res) => {
  const { id } = validate(idParam, req.params);
  res.json({ decisions: await listDecisionsForIncident(id) });
});

/** POST /api/dispatch/decisions/:id/accept */
dispatchRouter.post('/decisions/:id/accept', commanderOnly, async (req, res) => {
  const { id } = validate(idParam, req.params);
  res.json({ decision: await decide(id, req.user!, { action: 'accept' }) });
});

/** POST /api/dispatch/decisions/:id/override  { resourceId, reason? } */
dispatchRouter.post('/decisions/:id/override', commanderOnly, async (req, res) => {
  const { id } = validate(idParam, req.params);
  const body = validate(
    z.object({
      resourceId: z.number().int().positive('Please choose a unit'),
      reason: z.string().trim().max(300).optional(),
    }),
    req.body,
  );
  res.json({ decision: await decide(id, req.user!, { action: 'override', ...body }) });
});

/** GET /api/dispatch/trucks-on-trips  -> supply trucks on a food / water trip (to add an extra stop) */
dispatchRouter.get('/trucks-on-trips', canView, async (_req, res) => {
  res.json({ trucks: await listTrucksOnFoodTrips() });
});

/** POST /api/dispatch/incidents/:id/add-stop  { resourceId }  (multi-stop trip for a supply truck) */
dispatchRouter.post('/incidents/:id/add-stop', commanderOnly, async (req, res) => {
  const { id } = validate(idParam, req.params);
  const { resourceId } = validate(z.object({ resourceId: z.number().int().positive('Please choose a truck') }), req.body);
  res.json({ incident: await addTripStop(id, resourceId, req.user!) });
});

/** POST /api/dispatch/units/:id/redirect  { incidentId, reason? }  (send a moving unit somewhere more urgent) */
dispatchRouter.post('/units/:id/redirect', commanderOnly, async (req, res) => {
  const { id } = validate(idParam, req.params);
  const body = validate(
    z.object({
      incidentId: z.number().int().positive('Please choose an incident'),
      reason: z.string().trim().max(300).optional(),
    }),
    req.body,
  );
  res.json({ incident: await redirectUnit(id, body.incidentId, body.reason, req.user!) });
});

/**
 * GET /api/dispatch/route?resourceId=1&incidentId=2  -> road route to draw on the map.
 * For a unit already driving there, it is the road still ahead of it (the
 * simulated route, including any re-routing); otherwise a fresh OSRM route.
 */
dispatchRouter.get('/route', canView, async (req, res) => {
  const { resourceId, incidentId } = validate(
    z.object({ resourceId: z.coerce.number().int().positive(), incidentId: z.coerce.number().int().positive() }),
    req.query,
  );
  const active = getActiveRoute(resourceId, incidentId);
  if (active) {
    res.json({ route: { path: active, source: 'osrm', durationSeconds: null, distanceMeters: null } });
    return;
  }
  const [resource, incident] = await Promise.all([getResource(resourceId), getIncident(incidentId)]);
  res.json({ route: await getRoute(resource, incident) });
});
