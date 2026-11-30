import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { notFound } from '../../utils/httpError';
import { listReportsInBatch } from '../reports/reports.service';
import { getBatch, listRecentBatches } from './batch.service';
import { getBatchStatus } from './batchStatus';

export const batchesRouter = Router();

batchesRouter.use(requireRole('commander', 'admin'));

/** GET /api/batches/status  -> next batch time, reports waiting, last batch */
batchesRouter.get('/status', async (_req, res) => {
  res.json({ status: await getBatchStatus() });
});

/** GET /api/batches  -> the latest batches, newest first */
batchesRouter.get('/', async (_req, res) => {
  res.json({ batches: await listRecentBatches() });
});

/** GET /api/batches/:id  -> one batch and every report in it, with its outcome */
batchesRouter.get('/:id', async (req, res) => {
  const { id } = validate(z.object({ id: z.coerce.number().int().positive() }), req.params);
  const batch = await getBatch(id);
  if (!batch) throw notFound(`Batch #${id} was not found.`);
  res.json({ batch, reports: await listReportsInBatch(id) });
});
