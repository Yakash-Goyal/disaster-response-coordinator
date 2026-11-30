import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { getBatchStatus } from '../batches/batchStatus';
import {
  dismissReport,
  getReport,
  listRecentReports,
  listReportsNeedingLocation,
  queueReport,
  setReportLocation,
} from './reports.service';

export const reportsRouter = Router();

const idParam = z.object({ id: z.coerce.number().int().positive() });

const manualReportSchema = z.object({
  text: z.string().trim().min(10, 'Please describe what happened (at least 10 characters)').max(2000),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().max(200).optional(),
  reporter: z.string().trim().max(100).optional(),
  // Address returned by POST /api/uploads; nothing else is accepted.
  imageUrl: z
    .string()
    .regex(/^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp)$/, 'The photo address is not valid. Please upload the photo again.')
    .optional(),
});

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().max(200).optional(),
});

/**
 * POST /api/reports
 * Manual report entry, e.g. a control-room operator typing in a phone call
 * (simulates citizen reports, SRS 4.1). Like every other source, it is
 * queued and processed with the next batch.
 */
reportsRouter.post('/', requireRole('commander', 'admin'), async (req, res) => {
  const input = validate(manualReportSchema, req.body);
  const reportId = await queueReport({ ...input, source: 'manual', createdBy: req.user!.id });
  const { nextBatchAt } = await getBatchStatus();
  res.status(201).json({ reportId, status: 'queued', nextBatchAt });
});

/** GET /api/reports/recent  -> latest incoming reports from every channel */
reportsRouter.get('/recent', requireRole('commander', 'admin'), async (_req, res) => {
  res.json({ reports: await listRecentReports() });
});

/** GET /api/reports/needs-location  -> relevant reports whose location nobody could find */
reportsRouter.get('/needs-location', requireRole('commander', 'admin'), async (_req, res) => {
  res.json({ reports: await listReportsNeedingLocation() });
});

/** GET /api/reports/:id  -> one report with its processing status */
reportsRouter.get('/:id', requireRole('commander', 'admin'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  res.json({ report: await getReport(id) });
});

/** POST /api/reports/:id/location  { lat, lng, address? }  (commander pins a report) */
reportsRouter.post('/:id/location', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  const point = validate(locationSchema, req.body);
  res.json({ report: await setReportLocation(id, point, req.user!) });
});

/** POST /api/reports/:id/dismiss  (commander: no location, no action needed) */
reportsRouter.post('/:id/dismiss', requireRole('commander'), async (req, res) => {
  const { id } = validate(idParam, req.params);
  res.json({ report: await dismissReport(id, req.user!) });
});
