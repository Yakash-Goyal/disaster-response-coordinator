import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { pool } from './db/pool';
import { onEvent } from './events';
import { initRealtime } from './realtime/socket';
import { logger } from './utils/logger';
import { isAiConfigured } from './agents/triage/llmClassifier';
import { runSupervisor } from './agents/supervisor/supervisorGraph';
import { startBatchScheduler, stopBatchScheduler } from './modules/batches/batchScheduler';
import { registerSources, stopCrawler } from './modules/feeds/crawler';
import { blueskySource } from './modules/feeds/sources/bluesky';
import { mastodonSource } from './modules/feeds/sources/mastodon';
import { telegramSource } from './modules/feeds/sources/telegram';
import { weatherSource } from './modules/feeds/sources/weather';
import { applyUrgencyAging } from './modules/incidents/incidents.service';
import { handleBlockage, resumeTrips, startTrip, stopTrip } from './modules/simulation/vehicleSim';

/**
 * Starts the whole backend:
 *   REST API + Socket.IO (same port), batch clock (Supervisor Agent),
 *   social media crawler (off until a commander turns it on),
 *   urgency aging, and the vehicle simulation.
 *
 *   npm run dev                 development (the web app runs on Vite, port 5173)
 *   npm start -- --serve-client production (this server also serves the built web app)
 */
async function main() {
  // Check the database before accepting requests, so a wrong DATABASE_URL
  // shows a clear message instead of failing on the first click.
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    logger.error(`Cannot connect to the database. Check DATABASE_URL in server/.env (${(error as Error).message})`);
    process.exit(1);
  }

  const serveClient = process.argv.includes('--serve-client');
  const app = createApp({ serveClient });
  const server = http.createServer(app);
  initRealtime(server); // WebSockets share the same port as the API

  // Social media crawler + weather alerts: prepared now, polling only starts
  // when a commander turns monitoring on from the dashboard.
  registerSources([mastodonSource(), blueskySource(), telegramSource(), weatherSource()]);

  // Vehicle simulation: units move when sent, stop when they arrive or are freed,
  // and are re-routed around reported road blockages.
  onEvent('unit:dispatched', ({ resourceId, incidentId }) => startTrip(resourceId, incidentId));
  onEvent('unit:arrived', ({ resourceId }) => stopTrip(resourceId));
  onEvent('unit:freed', ({ resourceId }) => stopTrip(resourceId));
  onEvent('blockage:reported', ({ incidentId }) => handleBlockage(incidentId));

  // Supervisor Agent re-checks its recommendations whenever units change hands.
  onEvent('unit:dispatched', () => runSupervisor('recheck'));
  onEvent('unit:freed', () => runSupervisor('recheck'));
  onEvent('recheck:requested', () => runSupervisor('recheck'));

  // Batch processing runs all the time: every report waits for the next batch.
  await startBatchScheduler();
  await resumeTrips();

  // Urgency aging: once a minute, waiting incidents slowly gain priority.
  const agingTimer = setInterval(() => {
    applyUrgencyAging().catch((error) => logger.error('Urgency aging failed', error));
  }, 60_000);

  server.listen(env.PORT, () => {
    logger.info(
      serveClient
        ? `Disaster Response Coordinator running on http://localhost:${env.PORT}`
        : `API and live updates running on http://localhost:${env.PORT}`,
    );
    logger.info(
      isAiConfigured()
        ? `Triage Agent: AI mode (${env.GEMINI_MODEL})`
        : 'Triage Agent: keyword mode (add GEMINI_API_KEY to server/.env to enable AI)',
    );
  });

  const shutdown = () => {
    logger.info('Shutting down...');
    clearInterval(agingTimer);
    stopCrawler();
    stopBatchScheduler();
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
