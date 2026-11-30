import { query } from '../../db/pool';

/**
 * AFTER-ACTION ANALYTICS (SRS 4.12)
 *
 * Everything is calculated from data the system already stores:
 *   - response times from incidents.created_at / dispatched_at / resolved_at
 *   - AI acceptance rate from dispatch_decisions.human_action
 *   - unit utilisation from which unit was sent where, and for how long
 *   - classification and batch figures from reports and report_batches
 * Times are in minutes. Incidents merged into another one are left out.
 */

const minutes = (from: string, to: string) => `EXTRACT(EPOCH FROM (${to} - ${from})) / 60`;

export async function getAnalytics(days: number | null) {
  // $1 = start of the period (NULL = everything)
  const since = days ? new Date(Date.now() - days * 24 * 3600 * 1000) : null;
  const inPeriod = '($1::timestamptz IS NULL OR i.created_at >= $1)';

  const [summary] = await query(
    `SELECT COUNT(*)::int AS "incidents",
            COUNT(*) FILTER (WHERE i.status = 'resolved')::int AS "resolved",
            COUNT(*) FILTER (WHERE i.status <> 'resolved')::int AS "active",
            COUNT(*) FILTER (WHERE i.status = 'resolved' AND i.dispatched_at IS NULL)::int AS "closedWithoutUnit",
            ROUND(AVG(${minutes('i.created_at', 'i.dispatched_at')})::numeric, 1) AS "avgMinutesToDispatch",
            ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${minutes('i.created_at', 'i.dispatched_at')}))::numeric, 1)
              AS "medianMinutesToDispatch",
            ROUND(AVG(${minutes('i.dispatched_at', 'i.resolved_at')}) FILTER (WHERE i.dispatched_at IS NOT NULL)::numeric, 1)
              AS "avgMinutesOnJob",
            ROUND(AVG(${minutes('i.created_at', 'i.resolved_at')}) FILTER (WHERE i.dispatched_at IS NOT NULL)::numeric, 1)
              AS "avgMinutesToResolve"
       FROM incidents i
      WHERE i.merged_into_id IS NULL AND ${inPeriod}`,
    [since],
  );

  const byType = await query(
    `SELECT i.type, COUNT(*)::int AS "incidents",
            COUNT(*) FILTER (WHERE i.status = 'resolved')::int AS "resolved",
            ROUND(AVG(${minutes('i.created_at', 'i.dispatched_at')})::numeric, 1) AS "avgMinutesToDispatch",
            ROUND(AVG(${minutes('i.created_at', 'i.resolved_at')}) FILTER (WHERE i.dispatched_at IS NOT NULL)::numeric, 1)
              AS "avgMinutesToResolve"
       FROM incidents i
      WHERE i.merged_into_id IS NULL AND ${inPeriod}
      GROUP BY i.type ORDER BY "incidents" DESC`,
    [since],
  );

  // Recommendations the commander answered: accepted as suggested, or overridden.
  const decisions = await query(
    `SELECT d.requested_by AS "requestedBy",
            COUNT(*) FILTER (WHERE d.human_action = 'accepted')::int AS "accepted",
            COUNT(*) FILTER (WHERE d.human_action = 'overridden')::int AS "overridden",
            COUNT(*) FILTER (WHERE d.human_action = 'superseded')::int AS "superseded",
            COUNT(*) FILTER (WHERE d.human_action = 'pending')::int AS "pending"
       FROM dispatch_decisions d JOIN incidents i ON i.id = d.incident_id
      WHERE ${inPeriod}
      GROUP BY d.requested_by`,
    [since],
  );

  const overrideReasons = await query(
    `SELECT d.override_reason AS "reason", u.name AS "decidedBy", d.decided_at AS "decidedAt", d.incident_id AS "incidentId"
       FROM dispatch_decisions d JOIN incidents i ON i.id = d.incident_id LEFT JOIN users u ON u.id = d.decided_by
      WHERE d.human_action = 'overridden' AND ${inPeriod}
      ORDER BY d.decided_at DESC LIMIT 10`,
    [since],
  );

  // Who classified the incidents, and how often a commander changed the result.
  const classification = await query(
    `SELECT i.classified_by AS "classifiedBy", COUNT(*)::int AS "incidents"
       FROM incidents i WHERE i.merged_into_id IS NULL AND ${inPeriod}
      GROUP BY i.classified_by`,
    [since],
  );
  const [reviews] = await query(
    `SELECT COUNT(*) FILTER (WHERE action = 'incident.classification_confirmed')::int AS "confirmed",
            COUNT(*) FILTER (WHERE action = 'incident.reclassified')::int AS "corrected"
       FROM audit_log WHERE ($1::timestamptz IS NULL OR created_at >= $1)`,
    [since],
  );

  // Unit utilisation: each job runs from dispatch until the incident is resolved (or now, if still active).
  const periodStart = since ?? (await query<{ first: Date | null }>('SELECT MIN(created_at) AS first FROM incidents'))[0]?.first;
  const periodMinutes = periodStart ? Math.max(1, (Date.now() - new Date(periodStart).getTime()) / 60000) : 1;
  const units = await query(
    `SELECT r.id, r.code, r.type, r.home_base AS "homeBase",
            COUNT(j.incident_id)::int AS "jobs",
            ROUND(COALESCE(SUM(j.busy_minutes), 0)::numeric, 1) AS "busyMinutes"
       FROM resources r
       LEFT JOIN (
         SELECT d.resource_id, d.incident_id,
                ${minutes('i.dispatched_at', 'COALESCE(i.resolved_at, now())')} AS busy_minutes
           FROM dispatch_decisions d JOIN incidents i ON i.id = d.incident_id
          WHERE d.human_action IN ('accepted', 'overridden') AND i.dispatched_at IS NOT NULL AND ${inPeriod}
       ) j ON j.resource_id = r.id
      WHERE r.type <> 'shelter' AND r.retired_at IS NULL
      GROUP BY r.id ORDER BY "busyMinutes" DESC, r.code`,
    [since],
  );

  const recentResolved = await query(
    `SELECT i.id, i.title, i.type, i.severity, i.created_at AS "createdAt",
            ROUND(${minutes('i.created_at', 'i.dispatched_at')}::numeric, 1) AS "minutesToDispatch",
            ROUND(${minutes('i.created_at', 'i.resolved_at')}::numeric, 1) AS "minutesToResolve"
       FROM incidents i
      WHERE i.status = 'resolved' AND i.merged_into_id IS NULL AND ${inPeriod}
      ORDER BY i.resolved_at DESC LIMIT 30`,
    [since],
  );

  const [batches] = await query(
    `SELECT COUNT(*)::int AS "batches",
            COALESCE(SUM(report_count), 0)::int AS "reports",
            ROUND(AVG(report_count)::numeric, 1) AS "avgReportsPerBatch",
            COALESCE(SUM(ai_calls), 0)::int AS "aiCalls",
            COUNT(*) FILTER (WHERE method = 'ai')::int AS "aiBatches",
            COALESCE(SUM(skipped), 0)::int AS "skipped",
            COALESCE(SUM(needs_location), 0)::int AS "needsLocation",
            COUNT(*) FILTER (WHERE status = 'failed')::int AS "failed"
       FROM report_batches WHERE ($1::timestamptz IS NULL OR started_at >= $1)`,
    [since],
  );

  const sources = await query(
    `SELECT source, platform, COUNT(*)::int AS "reports"
       FROM reports WHERE ($1::timestamptz IS NULL OR created_at >= $1)
      GROUP BY source, platform ORDER BY "reports" DESC`,
    [since],
  );

  return {
    period: { days, since: since?.toISOString() ?? null, minutes: Math.round(periodMinutes) },
    summary,
    byType,
    decisions,
    overrideReasons,
    classification,
    reviews,
    units: units.map((u) => ({ ...u, utilisation: Math.min(1, Number(u.busyMinutes) / periodMinutes) })),
    recentResolved,
    batches,
    sources,
  };
}
