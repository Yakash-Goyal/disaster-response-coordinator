import type pg from 'pg';
import { recommendUnits, type Recommendation } from '../../agents/dispatch/dispatchAgent';
import { getTripOrder } from '../../agents/routing/routingAgent';
import { env } from '../../config/env';
import { pool, query, withTransaction } from '../../db/pool';
import { emitEvent } from '../../events';
import type { AuthUser } from '../../middleware/auth';
import { broadcast, sendToUser } from '../../realtime/socket';
import { badRequest, conflict, notFound } from '../../utils/httpError';
import { logAudit } from '../audit/audit.service';
import { getIncident, publishIncident, type Incident } from '../incidents/incidents.service';
import { notifyUser } from '../notifications/notify';
import { getResource, publish as publishResource } from '../resources/resources.service';

/** Why a recommendation must be decided by the commander (Supervisor escalation policy, SRS 4.7). */
export type EscalationReason = 'low_confidence' | 'high_stakes' | 'unit_conflict' | 'missing_equipment';

export interface DispatchDecision {
  id: number;
  incidentId: number;
  recommendedResourceId: number;
  resourceId: number | null;
  recommendation: { requirement: unknown; candidates: any[] };
  rationale: string;
  humanAction: 'pending' | 'accepted' | 'overridden' | 'superseded';
  overrideReason: string | null;
  decidedByName: string | null;
  requestedBy: 'commander' | 'supervisor';
  escalation: EscalationReason[];
  createdAt: string;
  decidedAt: string | null;
}

type Db = Pick<pg.Pool, 'query'> | pg.PoolClient;

const DECISION_SELECT = `
  SELECT d.id, d.incident_id AS "incidentId", d.recommended_resource_id AS "recommendedResourceId",
         d.resource_id AS "resourceId", d.agent_recommendation AS recommendation, d.rationale,
         d.human_action AS "humanAction", d.override_reason AS "overrideReason",
         u.name AS "decidedByName", d.requested_by AS "requestedBy", d.escalation,
         d.created_at AS "createdAt", d.decided_at AS "decidedAt"
    FROM dispatch_decisions d
    LEFT JOIN users u ON u.id = d.decided_by`;

async function getDecision(id: number, db: Db = pool): Promise<DispatchDecision> {
  const { rows } = await db.query<DispatchDecision>(`${DECISION_SELECT} WHERE d.id = $1`, [id]);
  if (!rows[0]) throw notFound(`Dispatch decision #${id} was not found.`);
  return rows[0];
}

export async function listDecisionsForIncident(incidentId: number): Promise<DispatchDecision[]> {
  return query<DispatchDecision>(`${DECISION_SELECT} WHERE d.incident_id = $1 ORDER BY d.created_at DESC`, [
    incidentId,
  ]);
}

/**
 * Units already recommended (pending) to incidents MORE urgent than this one.
 * They are not offered here, so two incidents never compete for one unit.
 */
async function unitsReservedAbove(incident: Incident): Promise<Map<number, number>> {
  const rows = await query<{ resourceId: number; incidentId: number }>(
    `SELECT d.recommended_resource_id AS "resourceId", d.incident_id AS "incidentId"
       FROM dispatch_decisions d JOIN incidents i ON i.id = d.incident_id
      WHERE d.human_action = 'pending' AND i.status = 'open' AND i.id <> $1
        AND (i.urgency_score > $2 OR (i.urgency_score = $2 AND i.created_at < $3))`,
    [incident.id, incident.urgencyScore, incident.createdAt],
  );
  return new Map(rows.map((r) => [r.resourceId, r.incidentId]));
}

/** The escalation policy: which recommendations a human must look at carefully. */
function escalationFor(incident: Incident, recommendation: Recommendation): EscalationReason[] {
  const reasons: EscalationReason[] = [];
  if (incident.needsReview || incident.confidence < env.TRIAGE_REVIEW_THRESHOLD) reasons.push('low_confidence');
  if (incident.severity >= 4) reasons.push('high_stakes');
  if (recommendation.conflict) reasons.push('unit_conflict');
  if (recommendation.candidates[0].missingCapabilities.length > 0) reasons.push('missing_equipment');
  return reasons;
}

/**
 * Runs the Dispatch Agent for an incident and stores its recommendation
 * as a PENDING decision. Any older pending recommendation is superseded.
 *
 * @param reserved units kept for more urgent incidents. The Supervisor passes
 *   its own list; for a commander's request it is read from the database.
 */
export async function createRecommendation(
  incidentId: number,
  options: { requestedBy?: 'commander' | 'supervisor'; reserved?: Map<number, number> } = {},
): Promise<DispatchDecision | null> {
  const requestedBy = options.requestedBy ?? 'commander';
  const incident = await getIncident(incidentId);
  if (incident.status !== 'open') {
    throw conflict('A unit has already been dispatched to this incident.');
  }

  const reserved = options.reserved ?? (await unitsReservedAbove(incident));
  const recommendation = await recommendUnits(incident, reserved);

  if (!recommendation) {
    // The Supervisor re-checks often; only a commander's request is logged, to keep the history readable.
    if (requestedBy === 'commander') {
      await logAudit({
        actorType: 'agent',
        actorName: 'Dispatch Agent',
        action: 'dispatch.no_candidates',
        entityType: 'incident',
        entityId: incidentId,
        summary:
          reserved.size > 0
            ? 'No suitable unit is free right now (the nearby ones are kept for more urgent incidents). The incident stays in the queue.'
            : 'No suitable unit is available right now. The incident stays in the queue.',
      });
    }
    return null;
  }

  const best = recommendation.candidates[0];
  const escalation = escalationFor(incident, recommendation);
  const decisionId = await withTransaction(async (client) => {
    await client.query(
      `UPDATE dispatch_decisions SET human_action = 'superseded'
        WHERE incident_id = $1 AND human_action = 'pending'`,
      [incidentId],
    );
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO dispatch_decisions (incident_id, recommended_resource_id, agent_recommendation, rationale,
                                       requested_by, escalation)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [incidentId, best.resourceId,
       { requirement: recommendation.requirement, candidates: recommendation.candidates },
       recommendation.rationale, requestedBy, escalation],
    );
    return rows[0].id;
  });

  await logAudit({
    actorType: 'agent',
    actorName: requestedBy === 'supervisor' ? 'Supervisor Agent' : 'Dispatch Agent',
    action: 'dispatch.recommended',
    entityType: 'dispatch_decision',
    entityId: decisionId,
    summary: recommendation.rationale,
    details: {
      candidates: recommendation.candidates.map((c) => ({ code: c.code, etaSeconds: c.etaSeconds, score: c.score })),
      escalation,
      conflict: recommendation.conflict,
    },
  });

  const decision = await getDecision(decisionId);
  broadcast('decision:updated', decision);
  await publishIncident(incidentId);
  return decision;
}

/** Sends the new task to the responders who crew a unit (SRS 4.5, 4.11). */
async function tellCrew(resourceId: number, incident: Incident, title: string) {
  const resource = await getResource(resourceId);
  const crew = await query<{ id: number }>('SELECT id FROM users WHERE resource_id = $1 AND active', [resourceId]);
  for (const member of crew) {
    sendToUser(member.id, 'task:assigned', { incident, resource });
    notifyUser(member.id, {
      level: 'urgent',
      title,
      message: `#${incident.id} ${incident.title}${incident.address ? `, ${incident.address.split(',')[0]}` : ''}`,
      incidentId: incident.id,
    });
  }
}

/**
 * The commander's answer to a recommendation (human-in-the-loop, SRS 5):
 *   accept   -> send the recommended unit
 *   override -> send a different unit chosen by the commander
 */
export async function decide(
  decisionId: number,
  user: AuthUser,
  choice: { action: 'accept' } | { action: 'override'; resourceId: number; reason?: string },
): Promise<DispatchDecision> {
  const result = await withTransaction(async (client) => {
    // Lock the decision so two commanders cannot answer it at the same time.
    const { rows } = await client.query(
      `SELECT id, incident_id AS "incidentId", recommended_resource_id AS "recommendedResourceId", human_action AS "humanAction"
         FROM dispatch_decisions WHERE id = $1 FOR UPDATE`,
      [decisionId],
    );
    const decision = rows[0];
    if (!decision) throw notFound(`Dispatch decision #${decisionId} was not found.`);
    if (decision.humanAction !== 'pending') {
      throw conflict('This recommendation was already answered or replaced. Please refresh it.');
    }

    const resourceId = choice.action === 'accept' ? decision.recommendedResourceId : choice.resourceId;
    if (choice.action === 'override' && resourceId === decision.recommendedResourceId) {
      throw badRequest('That is the recommended unit. Use "Send" to accept the recommendation.');
    }

    const incidentRows = await client.query(`SELECT status FROM incidents WHERE id = $1 FOR UPDATE`, [
      decision.incidentId,
    ]);
    if (incidentRows.rows[0]?.status !== 'open') throw conflict('This incident already has a unit assigned.');

    const resourceRows = await client.query(
      `SELECT code, type, status, retired_at AS "retiredAt" FROM resources WHERE id = $1 FOR UPDATE`,
      [resourceId],
    );
    const resource = resourceRows.rows[0];
    if (!resource) throw notFound('That unit no longer exists.');
    if (resource.type === 'shelter') throw badRequest('A shelter cannot be dispatched. Please choose a unit.');
    if (resource.retiredAt || resource.status !== 'available') {
      throw conflict(`${resource.code} is no longer available. Ask the agent for a new recommendation.`);
    }

    await client.query(
      `UPDATE resources SET status = 'en_route', assigned_incident_id = $2, updated_at = now() WHERE id = $1`,
      [resourceId, decision.incidentId],
    );
    await client.query(
      `UPDATE incidents SET status = 'dispatched', dispatched_at = now(), updated_at = now() WHERE id = $1`,
      [decision.incidentId],
    );
    await client.query(
      `UPDATE dispatch_decisions
          SET human_action = $2, resource_id = $3, override_reason = $4, decided_by = $5, decided_at = now()
        WHERE id = $1`,
      [decisionId, choice.action === 'accept' ? 'accepted' : 'overridden', resourceId,
       choice.action === 'override' ? choice.reason || null : null, user.id],
    );

    return { incidentId: decision.incidentId as number, resourceId: resourceId as number, code: resource.code as string };
  });

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: choice.action === 'accept' ? 'dispatch.accepted' : 'dispatch.overridden',
    entityType: 'dispatch_decision',
    entityId: decisionId,
    summary:
      choice.action === 'accept'
        ? `Accepted the recommendation and sent ${result.code}.`
        : `Overrode the recommendation and sent ${result.code} instead.` +
          (choice.reason ? ` Reason: ${choice.reason}` : ''),
  });

  const decision = await getDecision(decisionId);
  broadcast('decision:updated', decision);
  publishResource(await getResource(result.resourceId));
  const incident = await publishIncident(result.incidentId);

  // SRS 4.5 + 4.11: the task is pushed to the responder who crews this unit.
  await tellCrew(result.resourceId, incident, 'New task for your unit');
  // The vehicle simulation starts moving the unit; the Supervisor re-checks
  // recommendations that wanted this unit.
  emitEvent('unit:dispatched', { resourceId: result.resourceId, incidentId: result.incidentId });
  return decision;
}

/**
 * Multi-stop trips (SRS 4.6): a commander adds a food/water shortage incident
 * to a supply truck that is already on a food/water trip. The truck finishes
 * its current stop first; the later stops are put in the best order with
 * OSRM's trip service.
 */
export async function addTripStop(incidentId: number, resourceId: number, user: AuthUser): Promise<Incident> {
  const { code, currentIncidentId } = await withTransaction(async (client) => {
    const { rows: resources } = await client.query(
      `SELECT code, type, status, assigned_incident_id AS "assignedIncidentId", retired_at AS "retiredAt"
         FROM resources WHERE id = $1 FOR UPDATE`,
      [resourceId],
    );
    const truck = resources[0];
    if (!truck) throw notFound('That unit no longer exists.');
    if (truck.type !== 'supply_truck') throw badRequest('Only supply trucks can serve several places in one trip.');
    if (!truck.assignedIncidentId || truck.retiredAt) {
      throw conflict(`${truck.code} is not on a trip. Send it with "Send" or "Choose another unit" instead.`);
    }

    const { rows: incidents } = await client.query(
      `SELECT id, type, status FROM incidents WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
      [[incidentId, truck.assignedIncidentId]],
    );
    const target = incidents.find((i) => i.id === incidentId);
    const current = incidents.find((i) => i.id === truck.assignedIncidentId);
    if (!target) throw notFound(`Incident #${incidentId} was not found.`);
    if (target.status !== 'open') throw conflict('This incident already has a unit assigned.');
    if (target.type !== 'supply_shortage' || current?.type !== 'supply_shortage') {
      throw badRequest('Trips with several stops are only for food / water shortage incidents.');
    }

    // The first time, the truck's current job becomes stop 1 of the trip.
    await client.query(
      `INSERT INTO unit_stops (resource_id, incident_id, position) VALUES ($1, $2, 1)
       ON CONFLICT (resource_id, incident_id) DO NOTHING`,
      [resourceId, truck.assignedIncidentId],
    );
    await client.query(
      `INSERT INTO unit_stops (resource_id, incident_id, position)
       VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 1 FROM unit_stops WHERE resource_id = $1))`,
      [resourceId, incidentId],
    );
    await client.query(
      `UPDATE incidents SET status = 'dispatched', dispatched_at = now(), updated_at = now() WHERE id = $1`,
      [incidentId],
    );
    await client.query(
      `UPDATE dispatch_decisions SET human_action = 'superseded' WHERE incident_id = $1 AND human_action = 'pending'`,
      [incidentId],
    );
    return { code: truck.code as string, currentIncidentId: truck.assignedIncidentId as number };
  });

  await reorderTrip(resourceId, currentIncidentId);

  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'dispatch.stop_added',
    entityType: 'incident',
    entityId: incidentId,
    summary: `Added this incident as an extra stop to ${code}'s trip.`,
  });

  publishResource(await getResource(resourceId));
  await publishIncident(currentIncidentId);
  const incident = await publishIncident(incidentId);
  await tellCrew(resourceId, incident, 'Extra stop added to your trip');
  const crew = await query<{ id: number }>('SELECT id FROM users WHERE resource_id = $1 AND active', [resourceId]);
  for (const member of crew) sendToUser(member.id, 'task:updated', { resourceId });
  emitEvent('unit:dispatched', { resourceId, incidentId: currentIncidentId }); // keeps the same destination
  return incident;
}

/** Keeps the current stop first and orders the remaining stops with OSRM's trip service. */
async function reorderTrip(resourceId: number, currentIncidentId: number) {
  const stops = await query<{ incidentId: number; lat: number; lng: number }>(
    `SELECT s.incident_id AS "incidentId", ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng
       FROM unit_stops s JOIN incidents i ON i.id = s.incident_id
      WHERE s.resource_id = $1 AND s.status = 'pending' ORDER BY s.position`,
    [resourceId],
  );
  const current = stops.find((s) => s.incidentId === currentIncidentId);
  const later = stops.filter((s) => s.incidentId !== currentIncidentId);
  if (!current || later.length === 0) return;

  const order = await getTripOrder(current, later);
  const sequence = [current, ...order.map((i) => later[i])];
  await withTransaction(async (client) => {
    for (const [index, stop] of sequence.entries()) {
      await client.query('UPDATE unit_stops SET position = $3 WHERE resource_id = $1 AND incident_id = $2', [
        resourceId, stop.incidentId, index + 1,
      ]);
    }
  });
}

/**
 * Interrupt (SRS 4.6): the commander sends a unit that is on its way to a
 * more urgent incident instead. The first incident goes back to the queue.
 */
export async function redirectUnit(
  resourceId: number,
  newIncidentId: number,
  reason: string | undefined,
  user: AuthUser,
): Promise<Incident> {
  const { code, oldIncidentId } = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT code, status, assigned_incident_id AS "assignedIncidentId" FROM resources WHERE id = $1 FOR UPDATE`,
      [resourceId],
    );
    const unit = rows[0];
    if (!unit) throw notFound('That unit no longer exists.');
    if (unit.status !== 'en_route' || !unit.assignedIncidentId) {
      throw conflict(`${unit.code} is not on its way to an incident, so it cannot be redirected.`);
    }
    const { rows: stops } = await client.query('SELECT 1 FROM unit_stops WHERE resource_id = $1 AND status = $2', [
      resourceId, 'pending',
    ]);
    if (stops.length > 1) throw conflict(`${unit.code} is on a trip with several stops and cannot be redirected.`);
    if (unit.assignedIncidentId === newIncidentId) throw badRequest(`${unit.code} is already going to this incident.`);

    const { rows: incidents } = await client.query(
      'SELECT id, status FROM incidents WHERE id = ANY($1) ORDER BY id FOR UPDATE',
      [[newIncidentId, unit.assignedIncidentId]],
    );
    const target = incidents.find((i) => i.id === newIncidentId);
    if (!target) throw notFound(`Incident #${newIncidentId} was not found.`);
    if (target.status !== 'open') throw conflict('That incident already has a unit assigned.');

    // Old incident: back to the queue, waiting for a unit again.
    await client.query(
      `UPDATE incidents SET status = 'open', dispatched_at = NULL, updated_at = now() WHERE id = $1`,
      [unit.assignedIncidentId],
    );
    await client.query('DELETE FROM unit_stops WHERE resource_id = $1', [resourceId]);
    await client.query(
      `UPDATE resources SET assigned_incident_id = $2, updated_at = now() WHERE id = $1`,
      [resourceId, newIncidentId],
    );
    await client.query(
      `UPDATE incidents SET status = 'dispatched', dispatched_at = now(), updated_at = now() WHERE id = $1`,
      [newIncidentId],
    );
    await client.query(
      `UPDATE dispatch_decisions SET human_action = 'superseded' WHERE incident_id = $1 AND human_action = 'pending'`,
      [newIncidentId],
    );
    return { code: unit.code as string, oldIncidentId: unit.assignedIncidentId as number };
  });

  const why = reason ? ` Reason: ${reason}` : '';
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'dispatch.redirected',
    entityType: 'incident',
    entityId: newIncidentId,
    summary: `Redirected ${code} here from incident #${oldIncidentId}.${why}`,
  });
  await logAudit({
    actorType: 'human',
    actorName: user.name,
    action: 'dispatch.unit_taken_away',
    entityType: 'incident',
    entityId: oldIncidentId,
    summary: `Redirected ${code} to the more urgent incident #${newIncidentId}. This incident is waiting for a unit again.${why}`,
  });

  publishResource(await getResource(resourceId));
  await publishIncident(oldIncidentId);
  const incident = await publishIncident(newIncidentId);
  await tellCrew(resourceId, incident, 'Your unit has been redirected');
  emitEvent('unit:dispatched', { resourceId, incidentId: newIncidentId });
  emitEvent('recheck:requested', { reason: `incident #${oldIncidentId} needs a unit again` });
  return incident;
}

/** Supply trucks currently on a food / water trip, for the "Add to a truck's trip" choice. */
export async function listTrucksOnFoodTrips() {
  return query(
    `SELECT r.id, r.code, r.name, r.status, r.assigned_incident_id AS "assignedIncidentId",
            (SELECT COUNT(*)::int FROM unit_stops s WHERE s.resource_id = r.id AND s.status = 'pending') AS "stops",
            ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng
       FROM resources r JOIN incidents i ON i.id = r.assigned_incident_id
      WHERE r.type = 'supply_truck' AND r.retired_at IS NULL AND i.type = 'supply_shortage'
      ORDER BY r.code`,
  );
}
