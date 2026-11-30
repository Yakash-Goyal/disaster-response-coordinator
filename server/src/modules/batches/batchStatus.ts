import { env } from '../../config/env';
import { query } from '../../db/pool';
import { broadcast } from '../../realtime/socket';
import { logger } from '../../utils/logger';

/**
 * What the dashboard shows about batch processing: when the next batch runs,
 * how many reports are waiting, and the result of the last batch.
 * The scheduler (batchScheduler.ts) updates the timing; anything that queues
 * a report calls publishBatchStatus() so the "waiting" number stays live.
 */

export interface BatchSummary {
  id: number;
  status: 'processing' | 'done' | 'failed';
  method: 'ai' | 'rules' | null;
  reportCount: number;
  incidentsCreated: number;
  incidentsUpdated: number;
  needsLocation: number;
  skipped: number;
  aiCalls: number;
  summary: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface BatchStatus {
  windowSeconds: number;
  nextBatchAt: string | null;
  processing: boolean;
  waiting: number; // reports queued for the next batch
  lastBatch: BatchSummary | null;
}

export const BATCH_COLUMNS = `
  id, status, method, report_count AS "reportCount", incidents_created AS "incidentsCreated",
  incidents_updated AS "incidentsUpdated", needs_location AS "needsLocation", skipped,
  ai_calls AS "aiCalls", summary, error, started_at AS "startedAt", finished_at AS "finishedAt"`;

let nextBatchAt: Date | null = null;
let processing = false;

export function setNextBatchAt(date: Date | null) {
  nextBatchAt = date;
}

export function setProcessing(value: boolean) {
  processing = value;
}

export async function getBatchStatus(): Promise<BatchStatus> {
  const [{ waiting }] = await query<{ waiting: number }>(
    `SELECT COUNT(*)::int AS waiting FROM reports WHERE processing_status = 'queued'`,
  );
  const [lastBatch] = await query<BatchSummary>(
    `SELECT ${BATCH_COLUMNS} FROM report_batches WHERE status <> 'processing' ORDER BY id DESC LIMIT 1`,
  );
  return {
    windowSeconds: env.BATCH_WINDOW_SECONDS,
    nextBatchAt: nextBatchAt?.toISOString() ?? null,
    processing,
    waiting,
    lastBatch: lastBatch ?? null,
  };
}

// Many reports can be queued within a second (a crawler page, the feed);
// one status message for all of them is enough.
let pending: NodeJS.Timeout | null = null;

export function publishBatchStatus() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    getBatchStatus()
      .then((status) => broadcast('batch:status', status))
      .catch((error) => logger.error('Could not publish the batch status', error));
  }, 300);
}
