import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { getAnalytics } from './analytics.service';

export const analyticsRouter = Router();

analyticsRouter.use(requireRole('commander', 'admin'));

/** GET /api/analytics?days=7  (days omitted = everything) -> after-action figures */
analyticsRouter.get('/', async (req, res) => {
  const { days } = validate(z.object({ days: z.coerce.number().int().min(1).max(365).optional() }), req.query);
  res.json(await getAnalytics(days ?? null));
});
