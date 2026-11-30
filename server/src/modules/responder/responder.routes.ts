import { Router } from 'express';
import { z } from 'zod';
import { getRoute } from '../../agents/routing/routingAgent';
import { query } from '../../db/pool';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { conflict, forbidden } from '../../utils/httpError';
import { getIncident, getIncidentDetails, updateIncidentStatus } from '../incidents/incidents.service';
import { getResource } from '../resources/resources.service';
import { getActiveRoute } from '../simulation/vehicleSim';

/**
 * FIELD RESPONDER VIEW (SRS 4.9)
 * A responder sees only the unit they crew and its current task, and reports
 * "Arrived" and "Resolved" from their phone.
 */
export const responderRouter = Router();

responderRouter.use(requireRole('responder'));

/** The unit this responder crews, read fresh (an admin may have changed it since login). */
async function myUnitId(userId: number): Promise<number> {
  const [row] = await query<{ resourceId: number | null }>('SELECT resource_id AS "resourceId" FROM users WHERE id = $1', [userId]);
  if (!row?.resourceId) throw forbidden('You are not linked to a unit yet. Please contact the administrator.');
  return row.resourceId;
}

/** GET /api/responder/task  -> { resource, task: { incident, reports, route, stops } | null } */
responderRouter.get('/task', async (req, res) => {
  const resource = await getResource(await myUnitId(req.user!.id));
  if (!resource.assignedIncidentId) {
    res.json({ resource, task: null });
    return;
  }

  const { incident, reports } = await getIncidentDetails(resource.assignedIncidentId);
  const path =
    getActiveRoute(resource.id, incident.id) ??
    (incident.status === 'dispatched' ? (await getRoute(resource, incident)).path : null);
  const stops = await query(
    `SELECT s.incident_id AS "incidentId", i.title, i.address, i.status
       FROM unit_stops s JOIN incidents i ON i.id = s.incident_id
      WHERE s.resource_id = $1 AND s.status = 'pending' ORDER BY s.position`,
    [resource.id],
  );
  res.json({ resource, task: { incident, reports, route: path, stops } });
});

/** POST /api/responder/status  { status: 'on_scene' | 'resolved' }  for the unit's current incident */
responderRouter.post('/status', async (req, res) => {
  const { status } = validate(z.object({ status: z.enum(['on_scene', 'resolved']) }), req.body);
  const resource = await getResource(await myUnitId(req.user!.id));
  if (!resource.assignedIncidentId) throw conflict('Your unit has no task right now.');

  const incident = await getIncident(resource.assignedIncidentId);
  if (status === 'resolved' && incident.status !== 'on_scene') {
    throw conflict('Press "Arrived" first, when you are on scene.');
  }
  res.json({ incident: await updateIncidentStatus(incident.id, status, req.user!) });
});
