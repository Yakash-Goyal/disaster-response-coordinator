import type pg from 'pg';
import { agingPointsFor, computeUrgency } from '../../agents/triage/urgency';
import { env } from '../../config/env';
import { pool, query, withTransaction } from '../../db/pool';
import { INCIDENT_TYPE_LABELS, type IncidentStatus, type IncidentType } from '../../domain';
import { emitEvent } from '../../events';
import type { AuthUser } from '../../middleware/auth';
import { broadcast, sendToUser } from '../../realtime/socket';
import { badRequest, conflict, notFound } from '../../utils/httpError';
import { getIncidentHistory, logAudit } from '../audit/audit.service';
import { getResource, publish as publishResource } from '../resources/resources.service';

export interface AssignedUnit {
  id: number;
  code: string;
  name: string;
  type: string;
  status: string;
  /** false = this incident is a later stop of the unit's trip (multi-stop supply trucks). */
  isCurrentStop: boolean;
  /** For multi-stop trips: this incident's place in the remaining stops (1 = next), else null. */
  stopPosition: number | null;
  stopCount: number;
}

export interface Incident {
  id: number;
  title: string;
  type: IncidentType;
  severity: number;
  urgencyScore: number;
  urgencyReason: string;
  urgencyAging: number;
  urgencyAdjustment: number;
  urgencyAdjustmentReason: string | null;
  status: IncidentStatus;
  lat: number;
  lng: number;
  address: string | null;
  reportCount: number;
  confidence: number;
  needsReview: boolean;
  classifiedBy: 'ai' | 'rules' | 'commander';
  triageReason: string;
  createdAt: string;
  updatedAt: string;
  lastReportAt: string;
  dispatchedAt: string | null;
  resolvedAt: string | null;
  mergedIntoId: number | null;
  assignedUnits: AssignedUnit[];
  pendingDecisionId: number | null;
  /** Why the pending recommendation needs the commander (Supervisor escalation), e.g. ['high_stakes']. */
  pendingEscalation: string[] | null;
}

type Db = Pick<pg.Pool, 'query'> | pg.PoolClient;

const INCIDENT_SELECT = `
  SELECT i.id, i.title, i.type, i.severity, i.urgency_score AS "urgencyScore",
         i.urgency_reason AS "urgencyReason", i.urgency_aging AS "urgencyAging",
         i.urgency_adjustment AS "urgencyAdjustment", i.urgency_adjustment_reason AS "urgencyAdjustmentReason",
         i.status, ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng,
         i.address, i.report_count AS "reportCount", i.confidence, i.needs_review AS "needsReview",
         i.classified_by AS "classifiedBy", i.triage_reason AS "triageReason",
         i.created_at AS "createdAt", i.updated_at AS "updatedAt", i.last_report_at AS "lastReportAt",
         i.dispatched_at AS "dispatchedAt", i.resolved_at AS "resolvedAt", i.merged_into_id AS "mergedIntoId",
         -- Units working on this incident: its current unit, plus trucks that will come here as a later stop
         COALESCE((SELECT json_agg(json_build_object(
                     'id', r.id, 'code', r.code, 'name', r.name, 'type', r.type, 'status', r.status,
                     'isCurrentStop', r.assigned_incident_id IS NOT DISTINCT FROM i.id,
                     'stopPosition', (SELECT COUNT(*) FROM unit_stops s2
                                       WHERE s2.resource_id = r.id AND s2.status = 'pending' AND s2.position <= s.position),
                     'stopCount', (SELECT COUNT(*) FROM unit_stops s3 WHERE s3.resource_id = r.id AND s3.status = 'pending'))
                     ORDER BY r.code)
                     FROM resources r
                     LEFT JOIN unit_stops s ON s.resource_id = r.id AND s.incident_id = i.id AND s.status = 'pending'
                    WHERE r.assigned_incident_id = i.id OR s.id IS NOT NULL), '[]') AS "assignedUnits",
         (SELECT d.id FROM dispatch_decisions d
           WHERE d.incident_id = i.id AND d.human_action = 'pending'
           ORDER BY d.created_at DESC LIMIT 1) AS "pendingDecisionId",
         (SELECT d.escalation FROM dispatch_decisions d
           WHERE d.incident_id = i.id AND d.human_action = 'pending'
           ORDER BY d.created_at DESC LIMIT 1) AS "pendingEscalation"
    FROM incidents i`;

/**
 * The incident queue (SRS 4.3): all active incidents, most urgent first.
 * Ties are broken by age, so an older incident is not starved by newer ones.
 */
export async function listActiveIncidents(): Promise<Incident[]> {
  return query<Incident>(
    `${INCIDENT_SELECT} WHERE i.status <> 'resolved' ORDER BY i.urgency_score DESC, i.created_at ASC`,
  );
}

export async function listResolvedIncidents(limit = 50): Promise<Incident[]> {
  return query<Incident>(
    `${INCIDENT_SELECT} WHERE i.status = 'resolved' ORDER BY i.resolved_at DESC LIMIT $1`,
    [limit],
  );
}

export async function getIncident(id: number, db: Db = pool): Promise<Incident> {
  const { rows } = await db.query<Incident>(`${INCIDENT_SELECT} WHERE i.id = $1`, [id]);
  if (!rows[0]) throw notFound(`Incident #${id} was not found.`);
  return rows[0];
}

/** Full picture of one incident: details, its reports, and its history. */
export async function getIncidentDetails(id: number) {
  const incident = await getIncident(id);
  const reports = await query(
    `SELECT id, source, platform, text, address, reporter, url, image_url AS "imageUrl", reported_at AS "reportedAt",
            ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
       FROM reports WHERE incident_id = $1 ORDER BY reported_at ASC`,
    [id],
  );
  const history = await getIncidentHistory(id);
  return { incident, reports, history };
}

/** Sends the latest version of an incident to every open dashboard. */
export async function publishIncident(id: number): Promise<Incident> {
  const incident = await getIncident(id);
  broadcast('incident:updated', incident);
  return incident;
}

/**
 * Recomputes an incident's urgency score from all its parts
 * (severity, type, reports, waiting time, commander change).
 */
export async function recomputeUrgency(db: Db, id: number) {
  const { rows } = await db.query(
    `SELECT type, severity, report_count AS "reportCount", urgency_aging AS "aging", urgency_adjustment AS "adjustment"
       FROM incidents WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  const urgency = computeUrgency({
    severity: row.severity,
    type: row.type,
    reportCount: row.reportCount,
    agingPoints: Number(row.aging),
    adjustment: row.adjustment,
  });
  await db.query(`UPDATE incidents SET urgency_score = $2, urgency_reason = $3, updated_at = now() WHERE id = $1`, [
    id, urgency.score, urgency.reason,
  ]);
}

/**
 * Commander confirms or corrects the Triage Agent's classification (SRS 4.2:
 * low-confidence results are reviewed by a human instead of silently guessed).
 */
export async function reviewClassification(
  id: number,
  input: { type: IncidentType; severity: number },
  user: AuthUser,
): Promise<Incident> {
  const before = await getIncident(id);
  if (before.status === 'resolved') throw conflict('This incident is already resolved.');

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE incidents
          SET type = $2, severity = $3, confidence = 1, needs_review = false, classified_by = 'commander', updated_at = now()
        WHERE id = $1`,
      [id, input.type, input.severity],
    );
    await recomputeUrgency(client, id);
  });

  const changed = before.type !== input.type || before.severity !== input.severity;
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: changed ? 'incident.reclassified' : 'incident.classification_confirmed',
    entityType: 'incident',
    entityId: id,
    summary: changed
      ? `Corrected the classification from ${INCIDENT_TYPE_LABELS[before.type]} ` +
        `(severity ${before.severity}) to ${INCIDENT_TYPE_LABELS[input.type]} (severity ${input.severity}).`
      : `Confirmed the Triage Agent's classification.`,
    details: { before: { type: before.type, severity: before.severity }, after: input },
  });

  const incident = await publishIncident(id);
  if (changed && input.type === 'road_blockage') emitEvent('blockage:reported', { incidentId: id });
  return incident;
}

/**
 * Manual re-prioritisation (SRS 4.3): the commander moves an incident up or
 * down the queue by adding or removing points, with a reason.
 */
export async function setPriorityAdjustment(
  id: number,
  input: { adjustment: number; reason?: string },
  user: AuthUser,
): Promise<Incident> {
  const before = await getIncident(id);
  if (before.status === 'resolved') throw conflict('This incident is already resolved.');

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE incidents SET urgency_adjustment = $2, urgency_adjustment_reason = $3 WHERE id = $1`,
      [id, input.adjustment, input.adjustment === 0 ? null : input.reason || null],
    );
    await recomputeUrgency(client, id);
  });

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'incident.reprioritised',
    entityType: 'incident',
    entityId: id,
    summary:
      input.adjustment === 0
        ? 'Removed the manual priority change.'
        : `Changed the priority by ${input.adjustment > 0 ? '+' : ''}${input.adjustment} points.` +
          (input.reason ? ` Reason: ${input.reason}` : ''),
    details: { before: before.urgencyAdjustment, after: input.adjustment },
  });
  return publishIncident(id);
}

/**
 * Moves an incident forward: dispatched -> on_scene -> resolved.
 * Assigned units follow along. On resolve a unit becomes available again,
 * unless it is a supply truck with more stops on its trip: then it drives on
 * to the next stop.
 */
export async function updateIncidentStatus(
  id: number,
  status: 'on_scene' | 'resolved',
  user: AuthUser,
): Promise<Incident> {
  const { units, previousStatus, nextStops, freed } = await withTransaction(async (client) => {
    // Lock the row first so two people clicking at once cannot both change it.
    await client.query('SELECT id FROM incidents WHERE id = $1 FOR UPDATE', [id]);
    const incident = await getIncident(id, client);

    if (incident.status === 'resolved') throw conflict('This incident is already resolved.');
    const currentUnits = incident.assignedUnits.filter((u) => u.isCurrentStop).map((u) => u.id);
    const nextStops: { resourceId: number; incidentId: number }[] = [];
    const freed: number[] = [];

    if (status === 'on_scene') {
      if (incident.status !== 'dispatched' || currentUnits.length === 0) {
        throw conflict('A unit must be on its way to this incident before it can arrive on scene.');
      }
      await client.query(`UPDATE incidents SET status = 'on_scene', updated_at = now() WHERE id = $1`, [id]);
      // The unit has arrived, so its position is now the incident location.
      await client.query(
        `UPDATE resources r SET status = 'on_scene', location = i.location, updated_at = now()
           FROM incidents i WHERE i.id = $1 AND r.assigned_incident_id = $1`,
        [id],
      );
    } else {
      await client.query(
        `UPDATE incidents SET status = 'resolved', resolved_at = now(), needs_review = false, updated_at = now()
          WHERE id = $1`,
        [id],
      );
      // This incident is no longer a stop of any trip.
      await client.query(`UPDATE unit_stops SET status = 'done' WHERE incident_id = $1 AND status = 'pending'`, [id]);
      for (const resourceId of currentUnits) {
        const { rows } = await client.query<{ incidentId: number }>(
          `SELECT incident_id AS "incidentId" FROM unit_stops
            WHERE resource_id = $1 AND status = 'pending' ORDER BY position LIMIT 1`,
          [resourceId],
        );
        if (rows[0]) {
          await client.query(
            `UPDATE resources SET status = 'en_route', assigned_incident_id = $2, updated_at = now() WHERE id = $1`,
            [resourceId, rows[0].incidentId],
          );
          nextStops.push({ resourceId, incidentId: rows[0].incidentId });
        } else {
          await client.query(
            `UPDATE resources SET status = 'available', assigned_incident_id = NULL, updated_at = now() WHERE id = $1`,
            [resourceId],
          );
          await client.query('DELETE FROM unit_stops WHERE resource_id = $1', [resourceId]); // trip finished
          freed.push(resourceId);
        }
      }
      await client.query(
        `UPDATE dispatch_decisions SET human_action = 'superseded'
          WHERE incident_id = $1 AND human_action = 'pending'`,
        [id],
      );
    }
    return { units: incident.assignedUnits.map((u) => u.id), previousStatus: incident.status, nextStops, freed };
  });

  let summary = 'Marked the assigned unit as arrived on scene.';
  if (status === 'resolved') {
    summary =
      previousStatus === 'open'
        ? 'Closed the incident without sending a unit (no action needed).'
        : 'Marked the incident as resolved.' +
          (freed.length ? ' Assigned units are available again.' : '') +
          (nextStops.length ? ' The supply truck drives on to the next stop of its trip.' : '');
  }

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: `incident.${status}`,
    entityType: 'incident',
    entityId: id,
    summary,
  });

  for (const resourceId of units) publishResource(await getResource(resourceId));
  const incident = await publishIncident(id);

  if (status === 'on_scene') {
    for (const unit of incident.assignedUnits.filter((u) => u.isCurrentStop)) {
      emitEvent('unit:arrived', { resourceId: unit.id, incidentId: id });
    }
  }
  for (const stop of nextStops) {
    await publishIncident(stop.incidentId);
    emitEvent('unit:dispatched', stop);
    const crew = await query<{ id: number }>('SELECT id FROM users WHERE resource_id = $1 AND active', [stop.resourceId]);
    for (const member of crew) sendToUser(member.id, 'task:updated', { resourceId: stop.resourceId });
  }
  for (const resourceId of freed) {
    emitEvent('unit:freed', { resourceId });
    const crew = await query<{ id: number }>('SELECT id FROM users WHERE resource_id = $1 AND active', [resourceId]);
    for (const member of crew) sendToUser(member.id, 'task:updated', { resourceId });
  }
  return incident;
}

/**
 * Merge (SRS 4.3): a commander decides two incidents are the same event.
 * The reports of `sourceId` move into `targetId`; the source is closed with
 * a note pointing to the target.
 */
export async function mergeIncidents(sourceId: number, targetId: number, user: AuthUser): Promise<Incident> {
  if (sourceId === targetId) throw badRequest('Choose a different incident to merge into.');

  await withTransaction(async (client) => {
    // Lock both rows in id order, so two opposite merges cannot deadlock.
    await client.query('SELECT id FROM incidents WHERE id = ANY($1) ORDER BY id FOR UPDATE', [[sourceId, targetId]]);
    const source = await getIncident(sourceId, client);
    const target = await getIncident(targetId, client);
    if (source.status === 'resolved' || target.status === 'resolved') {
      throw conflict('Both incidents must still be active to merge them.');
    }
    if (source.assignedUnits.length > 0) {
      throw conflict(`Incident #${sourceId} has a unit assigned. Merge it the other way round, or resolve it first.`);
    }

    await client.query('UPDATE reports SET incident_id = $2 WHERE incident_id = $1', [sourceId, targetId]);
    await client.query(
      `UPDATE incidents
          SET report_count = report_count + $2,
              severity = GREATEST(severity, $3),
              last_report_at = GREATEST(last_report_at, $4::timestamptz),
              updated_at = now()
        WHERE id = $1`,
      [targetId, source.reportCount, source.severity, source.lastReportAt],
    );
    await recomputeUrgency(client, targetId);
    await client.query(
      `UPDATE incidents
          SET status = 'resolved', resolved_at = now(), needs_review = false, merged_into_id = $2, updated_at = now()
        WHERE id = $1`,
      [sourceId, targetId],
    );
    await client.query(
      `UPDATE dispatch_decisions SET human_action = 'superseded' WHERE incident_id = $1 AND human_action = 'pending'`,
      [sourceId],
    );
  });

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'incident.merged',
    entityType: 'incident',
    entityId: sourceId,
    summary: `Merged this incident into incident #${targetId} (same event). Its reports moved there.`,
  });
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'incident.merged_in',
    entityType: 'incident',
    entityId: targetId,
    summary: `Merged incident #${sourceId} into this one (same event).`,
  });

  await publishIncident(sourceId);
  return publishIncident(targetId);
}

/**
 * Split (SRS 4.3): some reports of an incident describe a different event.
 * They move into a new incident with the same classification, marked for
 * checking so the commander can correct it.
 */
export async function splitIncident(id: number, reportIds: number[], user: AuthUser): Promise<Incident> {
  const newId = await withTransaction(async (client) => {
    await client.query('SELECT id FROM incidents WHERE id = $1 FOR UPDATE', [id]);
    const incident = await getIncident(id, client);
    if (incident.status === 'resolved') throw conflict('This incident is already resolved.');

    const { rows: moving } = await client.query(
      `SELECT id, text, address, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
         FROM reports WHERE incident_id = $1 AND id = ANY($2) AND location IS NOT NULL ORDER BY reported_at`,
      [id, reportIds],
    );
    if (moving.length !== new Set(reportIds).size) throw badRequest('Some of the chosen reports do not belong to this incident.');
    if (moving.length >= incident.reportCount) throw badRequest('At least one report must stay with the original incident.');

    const first = moving[0];
    const title = String(first.text).replace(/\s+/g, ' ').trim().slice(0, 70);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO incidents (title, type, severity, location, address, report_count, confidence, needs_review,
                              classified_by, triage_reason)
       VALUES ($1, $2, $3, ST_MakePoint($4, $5)::geography, $6, $7, $8, true, $9, $10)
       RETURNING id`,
      [title, incident.type, incident.severity, first.lng, first.lat, first.address, moving.length, incident.confidence,
       incident.classifiedBy, `Split by a commander from incident #${id}. Please check the classification.`],
    );
    const created = rows[0].id;
    await client.query('UPDATE reports SET incident_id = $1 WHERE id = ANY($2)', [created, moving.map((r) => r.id)]);
    await client.query('UPDATE incidents SET report_count = report_count - $2 WHERE id = $1', [id, moving.length]);
    await recomputeUrgency(client, id);
    await recomputeUrgency(client, created);
    return created;
  });

  const ids = reportIds.map((r) => `#${r}`).join(', ');
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'incident.split',
    entityType: 'incident',
    entityId: id,
    summary: `Split report${reportIds.length > 1 ? 's' : ''} ${ids} off into a new incident #${newId}.`,
  });
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'incident.created_by_split',
    entityType: 'incident',
    entityId: newId,
    summary: `Created this incident from report${reportIds.length > 1 ? 's' : ''} ${ids} of incident #${id}.`,
  });

  await publishIncident(id);
  emitEvent('recheck:requested', { reason: `incident #${newId} was split off` }); // the Supervisor prepares a recommendation
  return publishIncident(newId);
}

/**
 * Urgency aging (SRS 4.3), run every minute: incidents still waiting for a
 * unit slowly gain points, so an old incident is not starved by newer ones.
 * Returns how many incidents changed.
 */
export async function applyUrgencyAging(): Promise<number> {
  const waiting = await query<{ id: number; minutes: number; aging: number }>(
    `SELECT id, EXTRACT(EPOCH FROM (now() - created_at)) / 60 AS minutes, urgency_aging AS aging
       FROM incidents WHERE status = 'open'`,
  );
  let changed = 0;
  for (const incident of waiting) {
    const points = agingPointsFor(
      Number(incident.minutes),
      env.URGENCY_AGING_EVERY_MINUTES,
      env.URGENCY_AGING_POINTS,
      env.URGENCY_AGING_MAX,
    );
    if (points === Number(incident.aging)) continue;
    await withTransaction(async (client) => {
      await client.query('UPDATE incidents SET urgency_aging = $2 WHERE id = $1', [incident.id, points]);
      await recomputeUrgency(client, incident.id);
    });
    await publishIncident(incident.id);
    changed += 1;
  }
  return changed;
}
