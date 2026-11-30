import { useRef, useState } from 'react';
import { api } from '../api/client';
import type { Report } from '../api/types';
import { useNow } from '../hooks/useNow';
import { timeAgo } from '../lib/format';
import { INCIDENT_TYPE_LABELS, SEVERITY_LABELS, reportOrigin } from '../lib/labels';
import { LocationPicker, type Point } from './LocationPicker';
import './NeedsLocationList.css';

interface Props {
  reports: Report[];
  canEdit: boolean;
}

/**
 * Social media posts that describe an emergency but say nowhere where it is.
 * A commander reads the post, clicks the spot on the map (or dismisses it),
 * and the report is processed with the next batch.
 */
export function NeedsLocationList({ reports, canEdit }: Props) {
  const now = useNow();
  const [open, setOpen] = useState(true);
  const [locating, setLocating] = useState<Report | null>(null);

  if (reports.length === 0) return null;

  return (
    <div className="needs-location">
      <button className="needs-location-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>Needs a location ({reports.length})</span>
        <span className="small muted">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <ul className="needs-location-items">
          {reports.map((report) => (
            <li key={report.id}>
              <p className="needs-location-text">{report.text}</p>
              <p className="small muted">
                {reportOrigin(report)}
                {report.reporter && ` · ${report.reporter}`} · {timeAgo(report.reportedAt, now)}
                {report.triage &&
                  ` · ${INCIDENT_TYPE_LABELS[report.triage.type]}, ${SEVERITY_LABELS[report.triage.severity]}`}
              </p>
              {canEdit && (
                <button className="btn btn-small" onClick={() => setLocating(report)}>
                  Set location
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {locating && <LocateDrawer key={locating.id} report={locating} onClose={() => setLocating(null)} />}
    </div>
  );
}

function LocateDrawer({ report, onClose }: { report: Report; onClose: () => void }) {
  const [point, setPoint] = useState<Point | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lookupId = useRef(0);
  const pick = async (p: Point) => {
    const id = ++lookupId.current; // ignore answers to older clicks
    setPoint(p);
    setAddress('Looking up address...');
    try {
      const data = await api.get<{ label: string | null }>(`/geocode/reverse?lat=${p.lat}&lng=${p.lng}`);
      if (id === lookupId.current) setAddress(data.label ?? '');
    } catch {
      if (id === lookupId.current) setAddress(''); // the pin still works without an address
    }
  };

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const save = () =>
    run(() =>
      api.post(`/reports/${report.id}/location`, {
        lat: point!.lat,
        lng: point!.lng,
        address: address && address !== 'Looking up address...' ? address : undefined,
      }),
    );

  const dismiss = () => {
    if (!window.confirm('Dismiss this report? Use this when it needs no action or cannot be located.')) return;
    void run(() => api.post(`/reports/${report.id}/dismiss`));
  };

  return (
    <div className="drawer-backdrop">
      <div className="drawer" role="dialog" aria-modal="true">
        <h2 className="drawer-title">Where did this happen?</h2>
        {error && <div className="alert alert-error drawer-error">{error}</div>}
        <blockquote className="locate-quote">{report.text}</blockquote>
        <p className="small muted">
          {reportOrigin(report)}
          {report.reporter && ` · ${report.reporter}`}
          {report.url && (
            <>
              {' · '}
              <a href={report.url} target="_blank" rel="noreferrer">
                Open the original post
              </a>
            </>
          )}
        </p>

        <div className="field locate-map">
          <label>Click the spot on the map</label>
          <LocationPicker value={point} onPick={pick} height={300} />
          <span className="hint">{point ? address || `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : 'No spot chosen yet.'}</span>
        </div>

        <p className="small muted">The report will be processed with the next batch.</p>
        <div className="action-row">
          <button className="btn btn-primary" onClick={save} disabled={busy || !point}>
            Save location
          </button>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-danger" onClick={dismiss} disabled={busy}>
            Dismiss report
          </button>
        </div>
      </div>
    </div>
  );
}
