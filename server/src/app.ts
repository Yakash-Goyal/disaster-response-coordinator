import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAiConfigured } from './agents/triage/llmClassifier';
import { env } from './config/env';
import { requireAuth } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { analyticsRouter } from './modules/analytics/analytics.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { authRouter } from './modules/auth/auth.routes';
import { batchesRouter } from './modules/batches/batches.routes';
import { dispatchRouter } from './modules/dispatch/dispatch.routes';
import { feedsRouter } from './modules/feeds/feeds.routes';
import { geocodeRouter } from './modules/geocode/geocode.routes';
import { incidentsRouter } from './modules/incidents/incidents.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { resourcesRouter } from './modules/resources/resources.routes';
import { responderRouter } from './modules/responder/responder.routes';
import { uploadsRouter } from './modules/uploads/uploads.routes';
import { usersRouter } from './modules/users/users.routes';
import { UPLOADS_DIR } from './utils/uploads';

/** The built React app (client/dist), served by this server in production. */
export const CLIENT_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');

export function createApp(options: { serveClient?: boolean } = {}) {
  const app = express();

  // Sensible security headers. The Content Security Policy only matters when
  // this server also serves the web app: it allows our own files plus the
  // OpenStreetMap map tiles. (No HTTPS upgrade, so it works on http://localhost.)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
          'upgrade-insecure-requests': null,
        },
      },
    }),
  );
  app.use(cors({ origin: env.CLIENT_ORIGIN }));
  app.use(express.json({ limit: '1mb' }));
  app.use(morgan('dev')); // one log line per request

  // Uploaded report photos. Public, like any image on a page (an <img> tag
  // cannot send a login token); the random file names cannot be guessed.
  app.use('/uploads', express.static(UPLOADS_DIR), notFoundHandler);

  // Public routes
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);

  // Everything below needs a logged-in user
  app.use('/api', requireAuth);

  app.get('/api/system', (_req, res) => {
    res.json({
      triageMode: isAiConfigured() ? 'ai' : 'rules',
      aiModel: isAiConfigured() ? env.GEMINI_MODEL : null,
    });
  });
  app.use('/api/reports', reportsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api/resources', resourcesRouter);
  app.use('/api/dispatch', dispatchRouter);
  app.use('/api/feeds', feedsRouter);
  app.use('/api/batches', batchesRouter);
  app.use('/api/geocode', geocodeRouter);
  app.use('/api/responder', responderRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api', notFoundHandler);

  // Production: serve the built web app from the same address.
  if (options.serveClient) {
    if (!existsSync(path.join(CLIENT_DIST, 'index.html'))) {
      throw new Error('The web app is not built yet. Run "npm run build" first.');
    }
    app.use(express.static(CLIENT_DIST));
    // Any other page address (e.g. /analytics after a reload) gets the app, which shows the right page.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
