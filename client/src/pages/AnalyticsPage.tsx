import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { IncidentType, ReportPlatform, ReportSource, ResourceType } from '../api/types';
import { INCIDENT_TYPE_LABELS, RESOURCE_TYPE_LABELS, reportOrigin } from '../lib/labels';
import './AnalyticsPage.css';

/** What GET /api/analytics returns (see server/src/modules/analytics/analytics.service.ts). */
interface Analytics {
  period: { days: number | null; since: string | null; minutes: number };
  summary: {
    incidents: number;
    resolved: number;
    active: number;
    closedWithoutUnit: number;
    avgMinutesToDispatch: number | null;
    medianMinutesToDispatch: number | null;
    avgMinutesOnJob: number | null;
    avgMinutesToResolve: number | null;
  };
  byType: { type: IncidentType; incidents: number; resolved: number; avgMinutesToDispatch: number | null; avgMinutesToResolve: number | null }[];
  decisions: { requestedBy: 'commander' | 'supervisor'; accepted: number; overridden: number; superseded: number; pending: number }[];
  overrideReasons: { reason: string | null; decidedBy: string | null; decidedAt: string; incidentId: number }[];
  classification: { classifiedBy: 'ai' | 'rules' | 'commander'; incidents: number }[];
  reviews: { confirmed: number; corrected: number };
  units: { id: number; code: string; type: ResourceType; homeBase: string; jobs: number; busyMinutes: number; utilisation: number }[];
  recentResolved: { id: number; title: string; type: IncidentType; severity: number; minutesToDispatch: number | null; minutesToResolve: number | null }[];
  batches: { batches: number; reports: number; avgReportsPerBatch: number | null; aiCalls: number; aiBatches: number; skipped: number; needsLocation: number; failed: number };
  sources: { source: ReportSource; platform: ReportPlatform | null; reports: number }[];
}

const PERIODS = [
  { days: 1, label: 'Last 24 hours' },
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 0, label: 'Everything' },
];

const CLASSIFIED_LABELS = { ai: 'AI triage agent', rules: 'Keyword rules', commander: 'Checked by a commander' };

/** "12.5 min", "2 h 5 min" or "-" when there is no data yet. */
function duration(minutesValue: number | null): string {
  if (minutesValue == null) return '-';
  const m = Number(minutesValue);
  if (m < 60) return `${m.toFixed(1)} min`;
  return `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
}

const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-');

/**
 * AFTER-ACTION ANALYTICS (SRS 4.12): how fast incidents were handled, how
 * busy each unit was, and how often commanders accepted the agents' suggestions.
 */
export function AnalyticsPage() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<Analytics>(days ? `/analytics?days=${days}` : '/analytics')
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [days]);

  const s = data?.summary;
  const answered = (data?.decisions ?? []).reduce((sum, d) => sum + d.accepted + d.overridden, 0);
  const accepted = (data?.decisions ?? []).reduce((sum, d) => sum + d.accepted, 0);
  const classifiedTotal = (data?.classification ?? []).reduce((sum, c) => sum + c.incidents, 0);
  const maxTypeCount = Math.max(1, ...(data?.byType ?? []).map((t) => t.incidents));
  const sourceTotal = (data?.sources ?? []).reduce((sum, x) => sum + x.reports, 0);

  return (
    <div className="analytics-page">
      <div className="analytics-header">
        <div>
          <h1>Analytics</h1>
          <p className="muted">After-action figures, worked out from what the system has recorded.</p>
        </div>
        <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {PERIODS.map((p) => (
            <option key={p.days} value={p.days}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {!data && !error && <div className="page-message">Loading...</div>}

      {data && s && (
        <>
          <section className="figures">
            <Figure value={String(s.incidents)} label="Incidents" />
            <Figure value={String(s.resolved)} label="Resolved" />
            <Figure value={String(s.active)} label="Still active" />
            <Figure value={duration(s.avgMinutesToDispatch)} label="Average time to send a unit" hint={`Median ${duration(s.medianMinutesToDispatch)}`} />
            <Figure value={duration(s.avgMinutesOnJob)} label="Average time on the job" hint="From sending to resolved" />
            <Figure value={duration(s.avgMinutesToResolve)} label="Average time to resolve" hint="From first report to resolved" />
          </section>

          <div className="analytics-grid">
            <section className="card card-body">
              <h2>Agent suggestions</h2>
              <p className="small muted">How often a commander sent the unit the agents suggested.</p>
              <p className="big-number">
                {percent(accepted, answered)} <span className="small muted">accepted ({accepted} of {answered})</span>
              </p>
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Suggested by</th>
                    <th>Accepted</th>
                    <th>Overridden</th>
                    <th>Replaced</th>
                  </tr>
                </thead>
                <tbody>
                  {data.decisions.map((d) => (
                    <tr key={d.requestedBy}>
                      <td>{d.requestedBy === 'supervisor' ? 'Supervisor agent' : 'Dispatch agent (on request)'}</td>
                      <td>{d.accepted}</td>
                      <td>{d.overridden}</td>
                      <td>{d.superseded}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.overrideReasons.length > 0 && (
                <>
                  <h3>Recent reasons for overriding</h3>
                  <ul className="reason-list">
                    {data.overrideReasons.map((r, i) => (
                      <li key={i} className="small">
                        <Link to={`/?incident=${r.incidentId}`}>#{r.incidentId}</Link> {r.reason ? `"${r.reason}"` : '(no reason given)'}
                        {r.decidedBy && <span className="muted"> · {r.decidedBy}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            <section className="card card-body">
              <h2>Classification</h2>
              <p className="small muted">Who classified the incidents.</p>
              <table className="table compact">
                <tbody>
                  {data.classification.map((c) => (
                    <tr key={c.classifiedBy}>
                      <td>{CLASSIFIED_LABELS[c.classifiedBy]}</td>
                      <td className="bar-cell">
                        <meter min={0} max={classifiedTotal || 1} value={c.incidents} />
                      </td>
                      <td>{c.incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="small">
                Commanders confirmed {data.reviews.confirmed} classification{data.reviews.confirmed === 1 ? '' : 's'} and
                corrected {data.reviews.corrected}.
              </p>

              <h3>Batches</h3>
              <p className="small">
                {data.batches.batches} batches with {data.batches.reports} reports (about {data.batches.avgReportsPerBatch ?? 0} per
                batch), using {data.batches.aiCalls} AI call{data.batches.aiCalls === 1 ? '' : 's'} in total.{' '}
                {data.batches.skipped} reports were not used, {data.batches.needsLocation} needed a location
                {data.batches.failed ? `, ${data.batches.failed} batches failed and were retried` : ''}.
              </p>
            </section>
          </div>

          <section className="card card-body">
            <h2>By type of incident</h2>
            <div className="table-scroll">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Incidents</th>
                    <th />
                    <th>Resolved</th>
                    <th>Average time to send a unit</th>
                    <th>Average time to resolve</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byType.map((t) => (
                    <tr key={t.type}>
                      <td>{INCIDENT_TYPE_LABELS[t.type]}</td>
                      <td>{t.incidents}</td>
                      <td className="bar-cell">
                        <meter min={0} max={maxTypeCount} value={t.incidents} />
                      </td>
                      <td>{t.resolved}</td>
                      <td>{duration(t.avgMinutesToDispatch)}</td>
                      <td>{duration(t.avgMinutesToResolve)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card card-body">
            <h2>How busy each unit was</h2>
            <p className="small muted">Time on jobs (from being sent until the incident was resolved) as a share of the period.</p>
            <div className="table-scroll">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Type</th>
                    <th>Jobs</th>
                    <th>Time on jobs</th>
                    <th>Busy</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.units.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.code}</strong> <span className="small muted">{u.homeBase}</span>
                      </td>
                      <td>{RESOURCE_TYPE_LABELS[u.type]}</td>
                      <td>{u.jobs}</td>
                      <td>{duration(Number(u.busyMinutes))}</td>
                      <td>{Math.round(u.utilisation * 100)}%</td>
                      <td className="bar-cell">
                        <meter min={0} max={1} value={u.utilisation} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="analytics-grid">
            <section className="card card-body">
              <h2>Response time per incident</h2>
              <p className="small muted">The latest resolved incidents (time from the first report).</p>
              {data.recentResolved.length === 0 ? (
                <p className="small muted">No incidents resolved in this period yet.</p>
              ) : (
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>Incident</th>
                      <th>Unit sent after</th>
                      <th>Resolved after</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentResolved.map((i) => (
                      <tr key={i.id}>
                        <td>
                          #{i.id} {INCIDENT_TYPE_LABELS[i.type]}
                          <div className="small muted">{i.title}</div>
                        </td>
                        <td>{i.minutesToDispatch == null ? 'No unit needed' : duration(i.minutesToDispatch)}</td>
                        <td>{duration(i.minutesToResolve)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card card-body">
              <h2>Where reports came from</h2>
              <table className="table compact">
                <tbody>
                  {data.sources.map((x) => (
                    <tr key={`${x.source}-${x.platform}`}>
                      <td>{reportOrigin(x)}</td>
                      <td className="bar-cell">
                        <meter min={0} max={sourceTotal || 1} value={x.reports} />
                      </td>
                      <td>{x.reports}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Figure({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="figure">
      <span className="figure-value">{value}</span>
      <span className="figure-label">{label}</span>
      {hint && <span className="small faint">{hint}</span>}
    </div>
  );
}
