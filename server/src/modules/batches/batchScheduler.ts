import { env } from '../../config/env';
import { query } from '../../db/pool';
import { logger } from '../../utils/logger';
import { runSupervisor } from '../../agents/supervisor/supervisorGraph';
import { publishBatchStatus, setNextBatchAt, setProcessing } from './batchStatus';

/**
 * BATCH CLOCK
 *
 * Runs for as long as the server runs. Every BATCH_WINDOW_SECONDS it hands
 * everything collected in the queue to the batch processor. If a batch is
 * still running when the clock ticks (a slow AI call), that tick is skipped
 * and its reports simply wait for the next one, so batches never overlap.
 */

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function startBatchScheduler() {
  // If the server stopped in the middle of a batch, those reports go back
  // into the queue, so nothing is lost.
  const recovered = await query(
    `UPDATE reports SET processing_status = 'queued' WHERE processing_status = 'processing' RETURNING id`,
  );
  if (recovered.length) logger.warn(`Put ${recovered.length} unfinished report(s) back into the queue.`);
  await query(
    `UPDATE report_batches SET status = 'failed', error = 'The server stopped during this batch.', finished_at = now()
      WHERE status = 'processing'`,
  );

  const windowMs = env.BATCH_WINDOW_SECONDS * 1000;
  setNextBatchAt(new Date(Date.now() + windowMs));
  timer = setInterval(() => void tick(windowMs), windowMs);
  publishBatchStatus();
  logger.info(`Batch processing: every ${env.BATCH_WINDOW_SECONDS} s`);
}

export function stopBatchScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
  setNextBatchAt(null);
}

async function tick(windowMs: number) {
  setNextBatchAt(new Date(Date.now() + windowMs));
  if (running) {
    logger.warn('The previous batch is still running; its reports will be picked up by the next batch.');
    publishBatchStatus();
    return;
  }

  running = true;
  setProcessing(true);
  publishBatchStatus();
  try {
    // The Supervisor Agent runs the batch (Triage Agent) and then prepares unit recommendations.
    const batch = await runSupervisor('batch');
    if (batch) logger.info(batch.summary);
  } catch (error) {
    logger.error('Batch processing failed', error);
  } finally {
    running = false;
    setProcessing(false);
    publishBatchStatus();
  }
}
