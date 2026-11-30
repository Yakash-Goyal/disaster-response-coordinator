import type { IncidentType } from '../../domain';

/**
 * URGENCY SCORE (0-100), SRS 4.2 + 4.3: based on severity, number of
 * corroborating reports, incident type, how long it has been waiting,
 * and any manual change by a commander.
 *
 *   severity points      = severity x 15            (max 75)
 *   incident type points = see TYPE_POINTS below    (max 15)
 *   report points        = 2 per extra report       (max 10)
 *   waiting points       = urgency aging            (max URGENCY_AGING_MAX, 20 by default)
 *   commander change     = -30 .. +30
 *
 * The total is kept between 0 and 100. The weights are a simple,
 * explainable starting point and can be tuned with the analytics page.
 */
const TYPE_POINTS: Record<IncidentType, number> = {
  structural_collapse: 15,
  fire: 15,
  medical: 12,
  flood: 10,
  supply_shortage: 6,
  road_blockage: 5,
  power_outage: 5,
  other: 3,
};

export interface UrgencyInput {
  severity: number;
  type: IncidentType;
  reportCount: number;
  /** Points gained while waiting for a unit (urgency aging). */
  agingPoints?: number;
  /** Points a commander added (+) or removed (-) by hand. */
  adjustment?: number;
}

export interface Urgency {
  score: number;
  reason: string;
}

export function computeUrgency({ severity, type, reportCount, agingPoints = 0, adjustment = 0 }: UrgencyInput): Urgency {
  const severityPoints = severity * 15;
  const typePoints = TYPE_POINTS[type];
  const extraReports = Math.max(0, reportCount - 1);
  const reportPoints = Math.min(10, extraReports * 2);
  const raw = severityPoints + typePoints + reportPoints + agingPoints + adjustment;
  const score = Math.min(100, Math.max(0, Math.round(raw * 10) / 10));

  const parts = [
    `Severity ${severity} gives ${severityPoints} pts`,
    `incident type gives ${typePoints} pts`,
    extraReports > 0
      ? `${extraReports} confirming report${extraReports > 1 ? 's' : ''} add${extraReports > 1 ? '' : 's'} ${reportPoints} pts`
      : 'no confirming reports yet',
  ];
  if (agingPoints > 0) parts.push(`waiting for a unit adds ${agingPoints} pts`);
  if (adjustment !== 0) parts.push(`a commander ${adjustment > 0 ? 'added' : 'removed'} ${Math.abs(adjustment)} pts`);
  let reason = parts.join(', ') + '.';
  if (raw > 100) reason += ' Capped at 100.';
  if (raw < 0) reason += ' Kept at 0.';

  return { score, reason };
}

/**
 * Urgency aging (SRS 4.3): points an incident gains for waiting without a
 * unit, so an old incident is not starved by newer ones.
 */
export function agingPointsFor(waitingMinutes: number, everyMinutes: number, pointsPerStep: number, max: number): number {
  const steps = Math.floor(Math.max(0, waitingMinutes) / everyMinutes);
  return Math.min(max, steps * pointsPerStep);
}
