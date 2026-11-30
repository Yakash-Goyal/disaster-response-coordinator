import { Router } from 'express';
import { requireRole } from '../../middleware/auth';
import { logAudit } from '../audit/audit.service';
import { getCrawlerStatus, startCrawler, stopCrawler } from './crawler';
import { queueFloodScenario } from './floodScenario';
import { getFeedStatus, rewindFeed, startFeed, stopFeed } from './socialFeed';

export const feedsRouter = Router();

feedsRouter.use(requireRole('commander', 'admin'));

/** GET /api/feeds/social  -> is the demo feed running, how many posts sent */
feedsRouter.get('/social', (_req, res) => {
  res.json({ status: getFeedStatus() });
});

/** POST /api/feeds/social/start | stop | rewind  (the demo feed) */
const feedActions = { start: startFeed, stop: stopFeed, rewind: rewindFeed };

for (const [name, action] of Object.entries(feedActions)) {
  feedsRouter.post(`/social/${name}`, async (req, res) => {
    const status = action();
    await logAudit({
      actorType: 'human',
      actorName: req.user!.name,
      action: `feed.${name}`,
      summary: `${name === 'start' ? 'Started' : name === 'stop' ? 'Stopped' : 'Rewound'} the demo social media feed.`,
    });
    res.json({ status });
  });
}

/** POST /api/feeds/scenario/flood  -> queues a burst of sample flood reports for the next batch */
feedsRouter.post('/scenario/flood', async (req, res) => {
  const queued = await queueFloodScenario();
  await logAudit({
    actorType: 'human',
    actorName: req.user!.name,
    action: 'feed.flood_scenario',
    summary: `Started the flood scenario: ${queued} sample reports were put in the queue for the next batch.`,
  });
  res.json({ queued });
});

/** GET /api/feeds/crawler  -> is social media monitoring on, and each source's status */
feedsRouter.get('/crawler', (_req, res) => {
  res.json({ status: getCrawlerStatus() });
});

/** POST /api/feeds/crawler/start | stop  (real platforms: Mastodon, Bluesky, Telegram) */
for (const [name, action] of Object.entries({ start: startCrawler, stop: stopCrawler })) {
  feedsRouter.post(`/crawler/${name}`, async (req, res) => {
    const status = action();
    await logAudit({
      actorType: 'human',
      actorName: req.user!.name,
      action: `crawler.${name}`,
      summary: `Turned social media monitoring ${name === 'start' ? 'on' : 'off'}.`,
    });
    res.json({ status });
  });
}
