import { query } from '../../db/pool';
import type { ReportPlatform, ReportSource, ReportStatus } from '../../domain';
import type { AuthUser } from '../../middleware/auth';
import { broadcast } from '../../realtime/socket';
import { conflict, notFound } from '../../utils/httpError';
import { logAudit } from '../audit/audit.service';
import { publishBatchStatus } from '../batches/batchStatus';

/**
 * REPORT QUEUE (SRS 4.1)
 *
 * Every source (the "Log a report" form, the demo feed, Mastodon, Bluesky,
 * Telegram) only SAVES a raw report here with status "queued". Nothing is
 * classified yet. Every BATCH_WINDOW_SECONDS the batch processor
 * (modules/batches/batch.service.ts) takes the whole queue and processes it
 * together.
 */

export interface ReportInput {
  source: ReportSource;
  platform?: ReportPlatform | null;
  /** The post's id on its platform; the same post is never stored twice. */
  externalId?: string | null;
  url?: string | null;
  /** Address of an attached photo (/uploads/...), if any. */
  imageUrl?: string | null;
  text: string;
  /** Unknown for most social media posts: the batch processor finds it from the text. */
  lat?: number | null;
  lng?: number | null;
  address?: string | null;
  reporter?: string | null;
  reportedAt?: Date;
  createdBy?: number | null;
}

export interface Report {
  id: number;
  source: ReportSource;
  platform: ReportPlatform | null;
  text: string;
  address: string | null;
  reporter: string | null;
  url: string | null;
  imageUrl: string | null;
  reportedAt: string;
  lat: number | null;
  lng: number | null;
  status: ReportStatus;
  skipReason: string | null;
  triage: Record<string, unknown> | null;
  incidentId: number | null;
  batchId: number | null;
}

export const REPORT_COLUMNS = `
  r.id, r.source, r.platform, r.text, r.address, r.reporter, r.url, r.image_url AS "imageUrl",
  r.reported_at AS "reportedAt",
  ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng,
  r.processing_status AS status, r.skip_reason AS "skipReason", r.triage,
  r.incident_id AS "incidentId", r.batch_id AS "batchId"`;

/**
 * Puts a report in the queue for the next batch.
 * Returns its id, or null if this exact post was already stored earlier
 * (same platform + same post id), which is how crawlers avoid duplicates.
 */
export async function queueReport(input: ReportInput): Promise<number | null> {
  const hasPoint = input.lat != null && input.lng != null;
  const rows = await query<{ id: number }>(
    `INSERT INTO reports (source, platform, external_id, url, text, location, address, reporter, reported_at, created_by,
                          image_url)
     VALUES ($1, $2, $3, $4, $5,
             CASE WHEN $6::boolean THEN ST_MakePoint($7, $8)::geography END,
             $9, $10, $11, $12, $13)
     ON CONFLICT (platform, external_id) DO NOTHING
     RETURNING id`,
    [input.source, input.platform ?? null, input.externalId ?? null, input.url ?? null, input.text,
     hasPoint, input.lng ?? 0, input.lat ?? 0, input.address ?? null, input.reporter ?? null,
     input.reportedAt ?? new Date(), input.createdBy ?? null, input.imageUrl ?? null],
  );
  if (rows.length === 0) return null;
  publishBatchStatus();
  return rows[0].id;
}

export async function getReport(id: number): Promise<Report> {
  const [report] = await query<Report>(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.id = $1`, [id]);
  if (!report) throw notFound(`Report #${id} was not found.`);
  return report;
}

/** Sends the latest version of a report to every open dashboard. */
export async function publishReport(id: number, extra: Record<string, unknown> = {}): Promise<Report> {
  const report = await getReport(id);
  broadcast('report:updated', { report, ...extra });
  return report;
}

/** Latest reports across all channels (for the "incoming reports" list). */
export async function listRecentReports(limit = 30): Promise<Report[]> {
  return query<Report>(`SELECT ${REPORT_COLUMNS} FROM reports r ORDER BY r.reported_at DESC, r.id DESC LIMIT $1`, [limit]);
}

/** Relevant reports nobody could locate, oldest first: a commander pins them on the map. */
export async function listReportsNeedingLocation(): Promise<Report[]> {
  return query<Report>(
    `SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.processing_status = 'needs_location' ORDER BY r.reported_at ASC`,
  );
}

/** Reports of one batch, for the batch details view. */
export async function listReportsInBatch(batchId: number): Promise<Report[]> {
  return query<Report>(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.batch_id = $1 ORDER BY r.id ASC`, [batchId]);
}

/**
 * A commander pins a report that had no location. It goes back into the
 * queue and is processed (classified, deduplicated) with the next batch.
 */
export async function setReportLocation(
  id: number,
  point: { lat: number; lng: number; address?: string },
  user: AuthUser,
): Promise<Report> {
  const rows = await query(
    `UPDATE reports
        SET location = ST_MakePoint($2, $3)::geography, address = COALESCE($4, address),
            processing_status = 'queued', skip_reason = NULL
      WHERE id = $1 AND processing_status = 'needs_location'
      RETURNING id`,
    [id, point.lng, point.lat, point.address ?? null],
  );
  if (rows.length === 0) await explainNotWaiting(id);

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'report.located',
    entityType: 'report',
    entityId: id,
    summary: `Set the location of report #${id}${point.address ? ` to ${point.address}` : ''}. It will be processed in the next batch.`,
  });
  publishBatchStatus();
  return publishReport(id);
}

/** A commander decides a report without a location needs no action. */
export async function dismissReport(id: number, user: AuthUser): Promise<Report> {
  const rows = await query(
    `UPDATE reports SET processing_status = 'skipped', skip_reason = 'Dismissed by a commander.'
      WHERE id = $1 AND processing_status = 'needs_location'
      RETURNING id`,
    [id],
  );
  if (rows.length === 0) await explainNotWaiting(id);

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'report.dismissed',
    entityType: 'report',
    entityId: id,
    summary: `Dismissed report #${id} (no location, no action needed).`,
  });
  return publishReport(id);
}

/** Clear message when someone else already handled the report. */
async function explainNotWaiting(id: number): Promise<never> {
  await getReport(id); // 404 if it does not exist
  throw conflict('This report is no longer waiting for a location. Someone may have handled it already.');
}
