import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv({ quiet: true });

/** "a, b ,c" -> ['a', 'b', 'c'] (empty items removed). Used for lists in .env. */
const commaList = (defaultValue: string) =>
  z
    .string()
    .default(defaultValue)
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    );

/**
 * All configuration comes from environment variables (the .env file).
 * We validate it once at startup so a missing or wrong value fails fast
 * with a clear message, instead of breaking later in some random place.
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('12h'),

  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),

  OSRM_URL: z.string().url().default('https://router.project-osrm.org'),
  NOMINATIM_URL: z.string().url().default('https://nominatim.openstreetmap.org'),

  DEDUP_RADIUS_METERS: z.coerce.number().positive().default(500),
  DEDUP_WINDOW_MINUTES: z.coerce.number().int().positive().default(60),
  TRIAGE_REVIEW_THRESHOLD: z.coerce.number().min(0).max(1).default(0.6),

  SOCIAL_FEED_INTERVAL_SECONDS: z.coerce.number().positive().default(5),

  // Batch processing: reports are collected for this long, then processed together
  BATCH_WINDOW_SECONDS: z.coerce.number().int().min(5).default(60),

  // Crawler: posts older than this are ignored as out of date
  CRAWL_MAX_AGE_MINUTES: z.coerce.number().int().positive().default(60),

  // Mastodon: public hashtag timelines (no key needed)
  MASTODON_INSTANCE: z.string().url().default('https://mastodon.social'),
  MASTODON_TAGS: commaList('chennairains,chennaifloods,chennaiflood,chennairain'),
  MASTODON_POLL_SECONDS: z.coerce.number().int().min(10).default(60),

  // Bluesky: post search needs a logged-in account (use an app password)
  BLUESKY_SERVICE: z.string().url().default('https://bsky.social'),
  BLUESKY_IDENTIFIER: z.string().default(''),
  BLUESKY_APP_PASSWORD: z.string().default(''),
  BLUESKY_QUERIES: commaList('chennai flood,chennai rain,chennai waterlogging'),
  BLUESKY_POLL_SECONDS: z.coerce.number().int().min(10).default(60),

  // Telegram: a bot that people send reports (and their location) to
  TELEGRAM_BOT_TOKEN: z.string().default(''),

  // Weather alerts from Open-Meteo (no key needed for non-commercial use)
  OPEN_METEO_URL: z.string().url().default('https://api.open-meteo.com'),
  WEATHER_POLL_MINUTES: z.coerce.number().int().min(5).default(15),
  WEATHER_RAIN_MM_PER_HOUR: z.coerce.number().positive().default(7.6),
  WEATHER_GUST_KMH: z.coerce.number().positive().default(62),

  // Urgency aging: waiting incidents slowly gain priority
  URGENCY_AGING_EVERY_MINUTES: z.coerce.number().int().positive().default(10),
  URGENCY_AGING_POINTS: z.coerce.number().positive().default(2),
  URGENCY_AGING_MAX: z.coerce.number().min(0).default(20),

  // Supervisor Agent: most recommendations it prepares after one batch
  SUPERVISOR_MAX_RECOMMENDATIONS: z.coerce.number().int().min(0).default(15),

  // Vehicle simulation: how much faster than real time units move on the map
  SIM_SPEED_FACTOR: z.coerce.number().positive().default(10),
  // Re-routing: a route must stay this far away from reported road blockages
  REROUTE_CLEARANCE_METERS: z.coerce.number().positive().default(200),

  // Photos attached to reports
  UPLOAD_MAX_MB: z.coerce.number().positive().default(5),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid configuration in .env:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
