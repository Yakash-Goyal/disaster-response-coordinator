import type pg from 'pg';
import { locateReport } from '../../agents/triage/locator';
import { runBatchTriage } from '../../agents/triage/triageGraph';
import type { ReportOrigin, TriageResult } from '../../agents/triage/types';
import { computeUrgency } from '../../agents/triage/urgency';
import { env } from '../../config/env';
import { query, withTransaction } from '../../db/pool';
import { INCIDENT_TYPE_LABELS, SEVERITY_LABELS, type IncidentType, type ReportSource } from '../../domain';
import { straightLineMeters } from '../../utils/geo';
import { textKey } from '../../utils/text';
import { logAudit } from '../audit/audit.service';
import { emitEvent } from '../../events';
import { publishIncident, recomputeUrgency, type Incident } from '../incidents/incidents.service';
import { notifyControlRoom } from '../notifications/notify';
import { publishReport } from '../reports/reports.service';
import { BATCH_COLUMNS, type BatchSummary } from './batchStatus';

/**
 * BATCH PROCESSOR (SRS 4.1 + 4.2 + 4.3)
 *
 * Reports are not processed one by one. They wait in the queue, and every
 * BATCH_WINDOW_SECONDS this function processes the whole collection:
 *
 *   1. claim every queued report (they now belong to this batch)
 *   2. reposts: the same text twice in one batch is used once
 *   3. Triage Agent: ONE AI call classifies the whole batch
 *      (relevant?, type, severity, confidence, place name)
 *   4. location: GPS from the source, or found from the place name / text;
 *      unknown -> "needs location" (a commander pins it)
 *   5. group: same type within DEDUP_RADIUS_METERS = one event
 *   6. each group is merged into a matching active incident (PostGIS
 *      ST_DWithin, same rule as before) or becomes a new incident
 *   7. audit log, batch summary, live push
 */

/** A report taken out of the queue by this batch. */
export interface ClaimedReport {
  id: number;
  source: ReportSource;
  text: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  reportedAt: Date;
}

/** A relevant report whose location is known. */
export interface LocatedReport {
  report: ClaimedReport;
  triage: TriageResult;
  lat: number;
  lng: number;
  address: string | null;
}

/** Reports of one batch that describe the same event. */
export interface Group {
  type: IncidentType;
  anchor: { lat: number; lng: number }; // location of the earliest report
  members: LocatedReport[];
}

interface Outcome {
  status: 'processed' | 'needs_location' | 'skipped';
  skipReason?: string;
  triage?: TriageResult;
  incidentId?: number;
  merged?: boolean;
}

export async function processBatch(): Promise<BatchSummary | null> {
  const [{ waiting }] = await query<{ waiting: number }>(
    `SELECT COUNT(*)::int AS waiting FROM reports WHERE processing_status = 'queued'`,
  );
  if (waiting === 0) return null;

  // 1. Create the batch and claim everything queued right now.
  const [{ id: batchId }] = await query<{ id: number }>('INSERT INTO report_batches DEFAULT VALUES RETURNING id');
  const claimed = await query<ClaimedReport>(
    `UPDATE reports SET processing_status = 'processing', batch_id = $1
      WHERE processing_status = 'queued'
      RETURNING id, source, text, address, reported_at AS "reportedAt",
                ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng`,
    [batchId],
  );
  claimed.sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime() || a.id - b.id);

  try {
    return await processClaimed(batchId, claimed);
  } catch (error) {
    // Something unexpected (e.g. the database went away): put the reports
    // back in the queue so the next batch tries again. Nothing is lost.
    // Reports already added to an incident before the failure stay processed.
    const message = (error as Error).message ?? String(error);
    const requeued = await query(
      `UPDATE reports SET processing_status = 'queued' WHERE batch_id = $1 AND processing_status = 'processing'
       RETURNING id`,
      [batchId],
    );
    await query(
      `UPDATE report_batches SET status = 'failed', error = $2, report_count = $3, finished_at = now(),
              summary = 'The batch failed and its unfinished reports went back into the queue.'
        WHERE id = $1`,
      [batchId, message, claimed.length],
    );
    await logAudit({
      actorType: 'system',
      actorName: 'Batch processor',
      action: 'batch.failed',
      entityType: 'batch',
      entityId: batchId,
      summary: `Batch #${batchId} failed (${message}). ${requeued.length} of its ${claimed.length} report(s) went back into the queue.`,
    });
    return getBatch(batchId);
  }
}

/** How the Triage Agent should see a report's source. */
function originOf(source: ReportSource): ReportOrigin {
  if (source === 'manual') return 'control room';
  if (source === 'weather_api') return 'weather alert';
  return 'social media';
}

async function processClaimed(batchId: number, claimed: ClaimedReport[]): Promise<BatchSummary> {
  const outcomes = new Map<number, Outcome>();

  // 2. Reposts: keep the first copy of a text, skip the others.
  const firstWithText = new Map<string, number>();
  const toTriage: ClaimedReport[] = [];
  for (const report of claimed) {
    const key = textKey(report.text);
    const original = report.source === 'manual' ? undefined : firstWithText.get(key);
    if (original !== undefined) {
      outcomes.set(report.id, { status: 'skipped', skipReason: `Same text as report #${original} (a repost).` });
      continue;
    }
    if (key) firstWithText.set(key, report.id);
    toTriage.push(report);
  }

  // 3. Triage Agent: the whole batch in one go.
  const triage = await runBatchTriage(
    toTriage.map((report, index) => ({ ref: index + 1, text: report.text, origin: originOf(report.source) })),
  );

  // 4. Relevance and location.
  const located: LocatedReport[] = [];
  for (const [index, report] of toTriage.entries()) {
    const result = triage.results.get(index + 1)!;
    if (!result.relevant) {
      outcomes.set(report.id, { status: 'skipped', skipReason: `Not an emergency report. ${result.reason}`, triage: result });
      continue;
    }
    if (report.lat != null && report.lng != null) {
      located.push({ report, triage: result, lat: report.lat, lng: report.lng, address: report.address });
      continue;
    }
    const found = await locateReport(report.text, result.locality);
    if (!found) {
      outcomes.set(report.id, { status: 'needs_location', triage: result });
      continue;
    }
    await query(`UPDATE reports SET location = ST_MakePoint($2, $3)::geography, address = $4 WHERE id = $1`, [
      report.id, found.lng, found.lat, found.address,
    ]);
    await logAudit({
      actorType: 'agent',
      actorName: 'Triage Agent',
      action: 'report.located',
      entityType: 'report',
      entityId: report.id,
      summary: `Found the location of report #${report.id}: ${found.how}.`,
    });
    located.push({ report, triage: result, lat: found.lat, lng: found.lng, address: found.address });
  }

  // 5 + 6. Group the located reports, then merge or create incidents.
  const createdIncidents = new Set<number>();
  const updatedIncidents = new Set<number>();
  const severityBefore = new Map<number, number>(); // existing incidents' severity before this batch
  for (const group of groupReports(located)) {
    const { incidentId, merged, previousSeverity } = await attachGroup(batchId, group);
    if (previousSeverity !== undefined && !severityBefore.has(incidentId)) severityBefore.set(incidentId, previousSeverity);
    (merged ? updatedIncidents : createdIncidents).add(incidentId);
    for (const member of group.members) {
      outcomes.set(member.report.id, { status: 'processed', triage: member.triage, incidentId, merged });
    }
  }

  // Save every report's outcome and write the classification to the audit log.
  for (const report of claimed) {
    const outcome = outcomes.get(report.id)!;
    await query(
      `UPDATE reports SET processing_status = $2, skip_reason = $3, triage = $4, incident_id = COALESCE($5, incident_id)
        WHERE id = $1`,
      [report.id, outcome.status, outcome.skipReason ?? null, outcome.triage ?? null, outcome.incidentId ?? null],
    );
    if (outcome.triage) await auditClassification(batchId, report.id, outcome);
  }

  // 7. Batch summary.
  const counts = {
    created: createdIncidents.size,
    updated: [...updatedIncidents].filter((id) => !createdIncidents.has(id)).length,
    needsLocation: [...outcomes.values()].filter((o) => o.status === 'needs_location').length,
    skipped: [...outcomes.values()].filter((o) => o.status === 'skipped').length,
  };
  const usedAi = [...triage.results.values()].some((r) => r.method === 'ai');
  const summary = describeBatch(batchId, claimed.length, counts, triage.aiCalls, usedAi, triage.aiError);

  await query(
    `UPDATE report_batches
        SET status = 'done', method = $2, report_count = $3, incidents_created = $4, incidents_updated = $5,
            needs_location = $6, skipped = $7, ai_calls = $8, summary = $9, error = $10, finished_at = now()
      WHERE id = $1`,
    [batchId, usedAi ? 'ai' : 'rules', claimed.length, counts.created, counts.updated, counts.needsLocation,
     counts.skipped, triage.aiCalls, summary, triage.aiError ?? null],
  );
  await logAudit({
    actorType: 'agent',
    actorName: 'Triage Agent',
    action: 'batch.processed',
    entityType: 'batch',
    entityId: batchId,
    summary,
    details: { ...counts, reports: claimed.length, aiCalls: triage.aiCalls },
  });

  // Live push: every touched incident, then every report (the form page and
  // the "Needs a location" list listen for their report).
  const incidents = new Map<number, Incident>();
  for (const id of new Set([...createdIncidents, ...updatedIncidents])) incidents.set(id, await publishIncident(id));

  // Alerts (SRS 4.11): a new severe/critical incident, or one that just became severe.
  for (const [id, incident] of incidents) {
    const before = severityBefore.get(id);
    const isNewSevere = incident.severity >= 4 && (createdIncidents.has(id) || (before !== undefined && before < 4));
    if (isNewSevere && incident.status !== 'resolved') {
      notifyControlRoom({
        level: 'urgent',
        title: `${incident.severity === 5 ? 'Critical' : 'Severe'} incident: ${INCIDENT_TYPE_LABELS[incident.type]}`,
        message: `#${incident.id} ${incident.title}${incident.address ? ` (${incident.address.split(',')[0]})` : ''}`,
        incidentId: incident.id,
      });
    }
    if (incident.type === 'road_blockage') emitEvent('blockage:reported', { incidentId: id });
  }
  for (const report of claimed) {
    const outcome = outcomes.get(report.id)!;
    await publishReport(report.id, {
      incident: outcome.incidentId ? incidents.get(outcome.incidentId) ?? null : null,
      merged: outcome.merged ?? null,
    });
  }

  return getBatch(batchId);
}

/**
 * Same rule as the deduplication against existing incidents: reports of the
 * same type within DEDUP_RADIUS_METERS are one event. "other" is never
 * grouped, because two vague reports nearby are not necessarily the same.
 * Reports are taken oldest first, so a group's anchor is its first report.
 */
export function groupReports(located: LocatedReport[]): Group[] {
  const groups: Group[] = [];
  for (const item of located) {
    const group =
      item.triage.type === 'other'
        ? undefined
        : groups.find(
            (g) => g.type === item.triage.type && straightLineMeters(g.anchor, item) <= env.DEDUP_RADIUS_METERS,
          );
    if (group) group.members.push(item);
    else groups.push({ type: item.triage.type, anchor: { lat: item.lat, lng: item.lng }, members: [item] });
  }
  return groups;
}

/** Merges a group into a matching active incident, or creates a new incident for it. */
async function attachGroup(
  batchId: number,
  group: Group,
): Promise<{ incidentId: number; merged: boolean; previousSeverity?: number }> {
  const latest = group.members[group.members.length - 1].report.reportedAt;
  const [duplicate] =
    group.type === 'other'
      ? []
      : await query<{ id: number; reportCount: number; severity: number; distance: number }>(
          `SELECT id, report_count AS "reportCount", severity,
                  ST_Distance(location, ST_MakePoint($2, $3)::geography) AS distance
             FROM incidents
            WHERE status <> 'resolved'
              AND type = $1
              AND ST_DWithin(location, ST_MakePoint($2, $3)::geography, $4)
              AND last_report_at >= $5::timestamptz - make_interval(mins => $6)
            ORDER BY location <-> ST_MakePoint($2, $3)::geography
            LIMIT 1`,
          [group.type, group.anchor.lng, group.anchor.lat, env.DEDUP_RADIUS_METERS, latest, env.DEDUP_WINDOW_MINUTES],
        );

  if (duplicate) {
    await mergeIntoIncident(duplicate.id, group);
    for (const [index, member] of group.members.entries()) {
      // The first report is the group's anchor, so its distance is the one the query measured.
      const distance = Math.round(duplicate.distance);
      await logAudit({
        actorType: 'agent',
        actorName: 'Triage Agent',
        action: 'report.merged',
        entityType: 'report',
        entityId: member.report.id,
        summary:
          `Report #${member.report.id} describes the same event as incident #${duplicate.id}` +
          (index === 0 ? ` (${distance} m away)` : '') +
          `, so it was merged. The incident now has ${duplicate.reportCount + index + 1} reports.`,
        details: { incidentId: duplicate.id, batchId },
      });
    }
    return { incidentId: duplicate.id, merged: true, previousSeverity: duplicate.severity };
  }

  const incidentId = await createIncident(group);
  const ids = group.members.map((m) => `#${m.report.id}`).join(', ');
  await logAudit({
    actorType: 'agent',
    actorName: 'Triage Agent',
    action: 'incident.created',
    entityType: 'incident',
    entityId: incidentId,
    summary:
      `Created incident #${incidentId} from ${group.members.length === 1 ? 'report' : 'reports'} ${ids} ` +
      `in batch #${batchId}: ${leadOf(group).triage.title}`,
  });
  return { incidentId, merged: false };
}

/** The member that best describes the group: highest severity, then highest confidence. */
function leadOf(group: Group): LocatedReport {
  return [...group.members].sort(
    (a, b) => b.triage.severity - a.triage.severity || b.triage.confidence - a.triage.confidence,
  )[0];
}

async function createIncident(group: Group): Promise<number> {
  const lead = leadOf(group);
  const first = group.members[0];
  const severity = Math.max(...group.members.map((m) => m.triage.severity));
  const confidence = Math.max(...group.members.map((m) => m.triage.confidence));
  // Flagged for checking only if every report of the group is uncertain.
  const needsReview = group.members.every((m) => m.triage.needsReview);
  const urgency = computeUrgency({ severity, type: group.type, reportCount: group.members.length });

  return withTransaction(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO incidents (title, type, severity, urgency_score, urgency_reason, location, address, report_count,
                              confidence, needs_review, classified_by, triage_reason)
       VALUES ($1, $2, $3, $4, $5, ST_MakePoint($6, $7)::geography, $8, $9, $10, $11, $12, $13)
       RETURNING id`,
      [lead.triage.title, group.type, severity, urgency.score, urgency.reason, first.lng, first.lat,
       first.address, group.members.length, confidence, needsReview, lead.triage.method, lead.triage.reason],
    );
    await linkReports(client, rows[0].id, group);
    return rows[0].id;
  });
}

/**
 * Links a group's reports to their incident AND marks them processed, inside
 * the same transaction as the incident change. If the batch fails later on,
 * only reports still marked 'processing' go back into the queue, so a report
 * that was already counted in an incident is never merged (counted) twice.
 */
async function linkReports(client: pg.PoolClient, incidentId: number, group: Group) {
  await client.query(`UPDATE reports SET incident_id = $1, processing_status = 'processed' WHERE id = ANY($2)`, [
    incidentId, group.members.map((m) => m.report.id),
  ]);
}

/**
 * Confirming reports raise the report count (a severity signal), keep the
 * highest severity seen, and recompute urgency. A commander's manual
 * classification is never overwritten by an agent.
 */
async function mergeIntoIncident(incidentId: number, group: Group) {
  await withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT type, severity, report_count AS "reportCount", classified_by AS "classifiedBy"
         FROM incidents WHERE id = $1 FOR UPDATE`,
      [incidentId],
    );
    const current = rows[0];
    const reviewedByHuman = current.classifiedBy === 'commander';
    const newSeverity = Math.max(...group.members.map((m) => m.triage.severity));
    const severity = reviewedByHuman ? current.severity : Math.max(current.severity, newSeverity);
    const reportCount = current.reportCount + group.members.length;
    const confidence = Math.max(...group.members.map((m) => m.triage.confidence));
    const allUncertain = group.members.every((m) => m.triage.needsReview);

    await client.query(
      `UPDATE incidents
          SET report_count = $2,
              severity = $3,
              confidence = CASE WHEN $4 THEN confidence ELSE GREATEST(confidence, $5) END,
              -- stays flagged only if the new reports are also uncertain
              needs_review = CASE WHEN $4 THEN false ELSE needs_review AND $6 END,
              last_report_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [incidentId, reportCount, severity, reviewedByHuman, confidence, allUncertain],
    );
    // Score from all parts: severity, type, reports, waiting time, commander change.
    await recomputeUrgency(client, incidentId);
    await linkReports(client, incidentId, group);
  });
}

async function auditClassification(batchId: number, reportId: number, outcome: Outcome) {
  const t = outcome.triage!;
  let summary: string;
  if (!t.relevant) {
    summary = `Report #${reportId} is not an emergency report, so it was not used` + (t.method === 'rules' ? ' (keyword rules).' : ' (AI).');
  } else {
    summary =
      `Classified report #${reportId} as ${INCIDENT_TYPE_LABELS[t.type]}, severity ${t.severity} ` +
      `(${SEVERITY_LABELS[t.severity]}), ${Math.round(t.confidence * 100)}% confident` +
      (t.method === 'rules' ? ' using keyword rules' : ' using AI') +
      ` (batch #${batchId}).` +
      (t.needsReview ? ' Flagged for human review.' : '') +
      (outcome.status === 'needs_location' ? ' Its location could not be found, so a commander is asked to set it.' : '');
  }
  await logAudit({
    actorType: 'agent',
    actorName: 'Triage Agent',
    action: 'report.classified',
    entityType: 'report',
    entityId: reportId,
    summary,
    details: { ...t, batchId },
  });
}

function describeBatch(
  batchId: number,
  reports: number,
  counts: { created: number; updated: number; needsLocation: number; skipped: number },
  aiCalls: number,
  usedAi: boolean,
  aiError: string | undefined,
): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [`${plural(counts.created, 'new incident')}`, `${plural(counts.updated, 'incident')} updated`];
  if (counts.needsLocation) parts.push(`${counts.needsLocation} need${counts.needsLocation === 1 ? 's' : ''} a location`);
  if (counts.skipped) parts.push(`${counts.skipped} skipped`);
  const how = usedAi
    ? `Classified with ${plural(aiCalls, 'AI call')}${aiError ? ' (some reports fell back to keyword rules)' : ''}.`
    : `Classified with keyword rules${aiCalls ? ' because the AI call failed' : ''}.`;
  return `Batch #${batchId}: ${plural(reports, 'report')} -> ${parts.join(', ')}. ${how}`;
}

export async function getBatch(id: number): Promise<BatchSummary> {
  const [batch] = await query<BatchSummary>(`SELECT ${BATCH_COLUMNS} FROM report_batches WHERE id = $1`, [id]);
  return batch;
}

export async function listRecentBatches(limit = 20): Promise<BatchSummary[]> {
  return query<BatchSummary>(`SELECT ${BATCH_COLUMNS} FROM report_batches ORDER BY id DESC LIMIT $1`, [limit]);
}
