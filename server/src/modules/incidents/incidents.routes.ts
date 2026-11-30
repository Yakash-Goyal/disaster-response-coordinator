import { Router } from 'express';
import { z } from 'zod';
import { INCIDENT_TYPES } from '../../domain';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as incidents from './incidents.service';

export const incidentsRouter = Router();

incidentsRouter.use(requireRole('commander', 'admin'));

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** GET /api/incidents            -> active incident queue, most urgent first
 *  GET /api/incidents?view=resolved -> recently resolved incidents */
incidentsRouter.get('/', async (req, res) => {
  const list =
    req.query.view === 'resolved' ? await incidents.listResolvedIncidents() : await incidents.listActiveIncidents();
  res.json({ incidents: list });
});

/** GET /api/incidents/:id  -> incident + its reports + its history */
incidentsRouter.get('/:id', async (req, res) => {
  const { id } = validate(idParam, req.params);
  res.json(await incidents.getIncidentDetails(id));
});

/** PUT /api/incidents/:id/classification  { type, severity }  (commander review) */
incidentsRouter.put('/:id/classification', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const input = validate(
    z.object({ type: z.enum(INCIDENT_TYPES), severity: z.number().int().min(1).max(5) }),
    req.body,
  );
  res.json({ incident: await incidents.reviewClassification(id, input, req.user!) });
});

/** PUT /api/incidents/:id/priority  { adjustment: -30..30, reason? }  (manual re-prioritisation) */
incidentsRouter.put('/:id/priority', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const input = validate(
    z.object({
      adjustment: z.number().int().min(-30, 'The change can be at most 30 points').max(30, 'The change can be at most 30 points'),
      reason: z.string().trim().max(300).optional(),
    }),
    req.body,
  );
  res.json({ incident: await incidents.setPriorityAdjustment(id, input, req.user!) });
});

/** POST /api/incidents/:id/status  { status: 'on_scene' | 'resolved' } */
incidentsRouter.post('/:id/status', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const { status } = validate(z.object({ status: z.enum(['on_scene', 'resolved']) }), req.body);
  res.json({ incident: await incidents.updateIncidentStatus(id, status, req.user!) });
});

/** POST /api/incidents/:id/merge  { intoId }  (this incident is the same event as intoId) */
incidentsRouter.post('/:id/merge', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const { intoId } = validate(z.object({ intoId: z.number().int().positive('Choose the incident to merge into') }), req.body);
  res.json({ incident: await incidents.mergeIncidents(id, intoId, req.user!) });
});

/** POST /api/incidents/:id/split  { reportIds }  (these reports are a different event) */
incidentsRouter.post('/:id/split', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const { reportIds } = validate(
    z.object({ reportIds: z.array(z.number().int().positive()).min(1, 'Choose at least one report to move') }),
    req.body,
  );
  res.json({ incident: await incidents.splitIncident(id, reportIds, req.user!) });
});
