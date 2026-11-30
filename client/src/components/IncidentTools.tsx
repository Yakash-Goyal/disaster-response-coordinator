import { useState } from 'react';
import { api } from '../api/client';
import type { Incident, Report } from '../api/types';
import { INCIDENT_TYPE_LABELS } from '../lib/labels';

/** Distance in km between two incidents, to list the nearest ones first. */
function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Priority: the score with its explanation, and (commander) a manual change
 * of up to 30 points up or down, with a reason (SRS 4.3 re-prioritisation).
 */
export function PrioritySection({ incident, canEdit }: { incident: Incident; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [adjustment, setAdjustment] = useState(incident.urgencyAdjustment);
  const [reason, setReason] = useState(incident.urgencyAdjustmentReason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isResolved = incident.status === 'resolved';

  const save = async (value: number) => {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/incidents/${incident.id}/priority`, { adjustment: value, reason: reason.trim() || undefined });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel-section">
      <div className="section-title">Priority</div>
      <p>
        <strong>Score {Math.round(incident.urgencyScore)}</strong>
        <span className="muted"> out of 100</span>
      </p>
      <p className="small muted">{incident.urgencyReason}</p>
      {incident.urgencyAdjustment !== 0 && incident.urgencyAdjustmentReason && (
        <p className="small muted">Reason for the manual change: "{incident.urgencyAdjustmentReason}"</p>
      )}
      {error && <div className="alert alert-error small">{error}</div>}

      {canEdit && !isResolved && !editing && (
        <button className="btn-link small tool-link" onClick={() => setEditing(true)}>
          Change priority
        </button>
      )}
      {editing && (
        <div className="review-form">
          <div className="row">
            <div className="field">
              <label htmlFor="prio-adj">Move up or down</label>
              <select id="prio-adj" className="select" value={adjustment} onChange={(e) => setAdjustment(Number(e.target.value))}>
                {[30, 25, 20, 15, 10, 5, 0, -5, -10, -15, -20, -25, -30].map((v) => (
                  <option key={v} value={v}>
                    {v > 0 ? `+${v} points (more urgent)` : v < 0 ? `${v} points (less urgent)` : 'No manual change'}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {adjustment !== 0 && (
            <div className="field">
              <label htmlFor="prio-reason">Reason</label>
              <input
                id="prio-reason"
                className="input"
                maxLength={300}
                placeholder="e.g. hospital nearby confirms many casualties"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          <div className="review-actions">
            <button className="btn btn-primary btn-small" onClick={() => save(adjustment)} disabled={busy}>
              {busy ? 'Saving...' : 'Save'}
            </button>
            <button className="btn btn-small" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Merge (SRS 4.3): this incident is the same event as another one. Its
 * reports move there and it is closed. Only possible while no unit is assigned.
 */
export function MergeTool({ incident, incidents }: { incident: Incident; incidents: Incident[] }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<number | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (incident.status === 'resolved' || incident.assignedUnits.length > 0) return null;

  const others = incidents
    .filter((i) => i.id !== incident.id)
    .map((i) => ({ incident: i, km: kmBetween(incident, i) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 15);

  const merge = async () => {
    if (target === '') return;
    if (!window.confirm(`Merge incident #${incident.id} into #${target}? Its reports move there and this incident is closed.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/incidents/${incident.id}/merge`, { intoId: target });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="tool-block">
      {!open ? (
        <button className="btn-link small tool-link" onClick={() => setOpen(true)}>
          Same event as another incident?
        </button>
      ) : (
        <div className="review-form">
          {error && <div className="alert alert-error small">{error}</div>}
          <div className="field">
            <label htmlFor="merge-target">Merge into (nearest first)</label>
            <select id="merge-target" className="select" value={target} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Choose an incident</option>
              {others.map(({ incident: i, km }) => (
                <option key={i.id} value={i.id}>
                  #{i.id} {INCIDENT_TYPE_LABELS[i.type]}: {i.title.slice(0, 40)} ({km.toFixed(1)} km)
                </option>
              ))}
            </select>
          </div>
          <div className="review-actions">
            <button className="btn btn-primary btn-small" onClick={merge} disabled={busy || target === ''}>
              Merge
            </button>
            <button className="btn btn-small" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Reports of the incident, with photos. A commander can pick reports that
 * describe a different event and move them into a new incident (split).
 */
export function ReportsSection({
  incident,
  reports,
  canEdit,
  originOf,
  timeOf,
}: {
  incident: Incident;
  reports: Report[];
  canEdit: boolean;
  originOf: (r: Report) => string;
  timeOf: (iso: string) => string;
}) {
  const [splitting, setSplitting] = useState(false);
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSplit = canEdit && incident.status !== 'resolved' && reports.length > 1;

  const toggle = (id: number) => setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const split = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/incidents/${incident.id}/split`, { reportIds: chosen });
      setSplitting(false);
      setChosen([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel-section">
      <div className="section-title">Reports ({reports.length})</div>
      {error && <div className="alert alert-error small">{error}</div>}
      {splitting && <p className="small muted">Tick the reports that describe a different event.</p>}
      <ul className="report-list">
        {reports.map((report) => (
          <li key={report.id} className={splitting ? 'is-choosing' : ''}>
            {splitting && (
              <input
                type="checkbox"
                aria-label={`Move report ${report.id}`}
                checked={chosen.includes(report.id)}
                onChange={() => toggle(report.id)}
              />
            )}
            <div>
              <p>{report.text}</p>
              {report.imageUrl && (
                <a href={report.imageUrl} target="_blank" rel="noreferrer">
                  <img className="report-photo" src={report.imageUrl} alt="Photo sent with the report" />
                </a>
              )}
              <p className="small muted">
                {originOf(report)}
                {report.reporter && ` · ${report.reporter}`} · {timeOf(report.reportedAt)}
                {report.url && (
                  <>
                    {' · '}
                    <a href={report.url} target="_blank" rel="noreferrer">
                      Original post
                    </a>
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {canSplit && !splitting && (
        <button className="btn-link small tool-link" onClick={() => setSplitting(true)}>
          Some reports are a different event?
        </button>
      )}
      {splitting && (
        <div className="review-actions">
          <button
            className="btn btn-primary btn-small"
            onClick={split}
            disabled={busy || chosen.length === 0 || chosen.length >= reports.length}
          >
            Move {chosen.length || ''} to a new incident
          </button>
          <button className="btn btn-small" onClick={() => { setSplitting(false); setChosen([]); }} disabled={busy}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
