import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { listAudit } from './audit.service';

export const auditRouter = Router();

auditRouter.use(requireRole('commander', 'admin'));

/** GET /api/audit?actorType=agent&area=dispatch&search=AMB-04&beforeId=500&limit=50 -> decision log, newest first */
auditRouter.get('/', async (req, res) => {
  const filter = validate(
    z.object({
      actorType: z.enum(['agent', 'human', 'system']).optional(),
      area: z.string().trim().regex(/^[a-z_]+$/, 'Unknown area').optional(),
      search: z.string().trim().max(100).optional(),
      beforeId: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    req.query,
  );
  res.json({ entries: await listAudit({ ...filter, search: filter.search || undefined }) });
});
