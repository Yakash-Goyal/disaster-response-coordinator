import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Incident, Report, ReportUpdate } from '../api/types';
import { LocationPicker, type Point } from '../components/LocationPicker';
import { useSocket } from '../hooks/SocketContext';
import { useNow } from '../hooks/useNow';
import { INCIDENT_TYPE_LABELS, SEVERITY_LABELS } from '../lib/labels';
import './NewReportPage.css';

interface SearchResult {
  label: string;
  lat: number;
  lng: number;
}

/** What the server answers when a report is saved: it waits for the next batch. */
interface Queued {
  reportId: number;
  nextBatchAt: string | null;
}

/** The outcome once the report's batch has run. */
interface Outcome {
  report: Report;
  incident: Incident | null;
  merged: boolean | null;
}

const isFinished = (report: Report) => report.status !== 'queued' && report.status !== 'processing';

/**
 * LOG A REPORT (SRS 4.1 - manual form entry)
 * For control-room staff writing down a phone call or walk-in report.
 * Like every other report it waits for the next batch, so after saving the
 * page shows a short countdown and then the result.
 */
export function NewReportPage() {
  const { socket, connected } = useSocket();
  const [text, setText] = useState('');
  const [reporter, setReporter] = useState('');
  const [point, setPoint] = useState<Point | null>(null);
  const [address, setAddress] = useState('');

  const [searchText, setSearchText] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [photo, setPhoto] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<Queued | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // The batch result arrives live over the socket...
  useEffect(() => {
    if (!socket || !queued) return;
    const onReport = (update: ReportUpdate) => {
      if (update.report.id === queued.reportId && isFinished(update.report)) {
        setOutcome({ report: update.report, incident: update.incident ?? null, merged: update.merged ?? null });
      }
    };
    socket.on('report:updated', onReport);
    return () => {
      socket.off('report:updated', onReport);
    };
  }, [socket, queued]);

  // ...and in case that message was missed (it came before we listened, or the
  // connection dropped), ask once when waiting starts and after a reconnect.
  useEffect(() => {
    if (!queued || !connected) return;
    let cancelled = false;
    api
      .get<{ report: Report }>(`/reports/${queued.reportId}`)
      .then(async ({ report }) => {
        if (!isFinished(report)) return;
        const incident = report.incidentId
          ? (await api.get<{ incident: Incident }>(`/incidents/${report.incidentId}`)).incident
          : null;
        if (!cancelled) setOutcome((current) => current ?? { report, incident, merged: null });
      })
      .catch(() => undefined); // the live message will still arrive
    return () => {
      cancelled = true;
    };
  }, [queued, connected]);

  const search = async () => {
    if (searchText.trim().length < 3) return;
    setSearching(true);
    setSearchError(null);
    try {
      const data = await api.get<{ results: SearchResult[] }>(
        `/geocode/search?q=${encodeURIComponent(searchText.trim())}`,
      );
      setResults(data.results);
      if (data.results.length === 0) setSearchError('No places found. Try another spelling, or click on the map.');
    } catch (e) {
      setSearchError((e as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const chooseResult = (r: SearchResult) => {
    setPoint({ lat: r.lat, lng: r.lng });
    setAddress(r.label);
    setResults([]);
  };

  const lookupId = useRef(0);
  const pickOnMap = async (p: Point) => {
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

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!point) {
      setError('Please choose where it happened: search for a place or click on the map.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // The photo goes first; the report then carries its address.
      const imageUrl = photo ? (await api.upload<{ url: string }>('/uploads', 'image', photo)).url : undefined;
      const data = await api.post<Queued>('/reports', {
        text: text.trim(),
        lat: point.lat,
        lng: point.lng,
        address: address && address !== 'Looking up address...' ? address : undefined,
        reporter: reporter.trim() || undefined,
        imageUrl,
      });
      setQueued(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const startOver = () => {
    setText('');
    setReporter('');
    setPoint(null);
    setAddress('');
    setSearchText('');
    setPhoto(null);
    setQueued(null);
    setOutcome(null);
  };

  if (queued) {
    return (
      <div className="report-page">
        <div className="card card-body report-result">
          <h1>Report saved</h1>
          {outcome ? <ResultDetails outcome={outcome} /> : <Waiting queued={queued} />}
          <div className="action-row">
            <Link className="btn btn-primary" to="/">
              Go to dashboard
            </Link>
            <button className="btn" onClick={startOver}>
              Log another report
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="report-page">
      <h1>Log a report</h1>
      <p className="muted report-intro">
        Write down what the caller tells you. The system collects reports for a short time and then processes them
        together: it classifies them, checks whether the event is already known, and adds them to the incident
        queue.
      </p>

      <form className="report-grid" onSubmit={handleSubmit} noValidate>
        <div className="card card-body">
          {error && <div className="alert alert-error report-error">{error}</div>}

          <div className="field">
            <label htmlFor="text">What happened?</label>
            <textarea
              id="text"
              className="textarea"
              rows={6}
              maxLength={2000}
              placeholder="e.g. Water has entered houses on 3rd Street, about knee deep. An elderly couple cannot get out."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <span className="hint">Include who is affected, how many people, and anything dangerous.</span>
          </div>

          <div className="field">
            <label htmlFor="reporter">Reported by (optional)</label>
            <input
              id="reporter"
              className="input"
              placeholder="Caller name or phone number"
              maxLength={100}
              value={reporter}
              onChange={(e) => setReporter(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="photo">Photo (optional)</label>
            <input
              id="photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
            <span className="hint">
              {photo ? `${photo.name} (${(photo.size / 1024 / 1024).toFixed(1)} MB)` : 'JPG, PNG or WebP, up to 5 MB.'}
            </span>
          </div>

          <div className="field">
            <label>Location</label>
            {point ? (
              <p className="chosen-location">{address || `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`}</p>
            ) : (
              <p className="hint">Not chosen yet. Search for a place or click on the map.</p>
            )}
          </div>

          <button className="btn btn-primary" type="submit" disabled={submitting || text.trim().length < 10}>
            {submitting ? 'Saving...' : 'Save report'}
          </button>
        </div>

        <div className="card card-body">
          <div className="field">
            <label htmlFor="search">Find a place</label>
            <div className="search-row">
              <input
                id="search"
                className="input"
                placeholder="Street, area or landmark in Chennai"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void search();
                  }
                }}
              />
              <button type="button" className="btn" onClick={search} disabled={searching || searchText.trim().length < 3}>
                {searching ? 'Searching...' : 'Search'}
              </button>
            </div>
            {searchError && <span className="hint">{searchError}</span>}
            {results.length > 0 && (
              <ul className="search-results">
                {results.map((r) => (
                  <li key={`${r.lat},${r.lng}`}>
                    <button type="button" onClick={() => chooseResult(r)}>
                      {r.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <LocationPicker value={point} onPick={pickOnMap} height={380} />
          <p className="hint map-hint">Click on the map to place or move the pin.</p>
        </div>
      </form>
    </div>
  );
}

function Waiting({ queued }: { queued: Queued }) {
  const now = useNow(1000);
  const secondsLeft = queued.nextBatchAt
    ? Math.max(0, Math.ceil((new Date(queued.nextBatchAt).getTime() - now) / 1000))
    : null;
  return (
    <div className="alert alert-info">
      {secondsLeft !== null && secondsLeft > 0 ? (
        <>
          It will be classified with the next batch, in about <strong>{secondsLeft} seconds</strong>. You can wait
          here for the result, or carry on: it will appear on the dashboard by itself.
        </>
      ) : (
        <>The batch is being processed. The result will appear here in a moment.</>
      )}
    </div>
  );
}

function ResultDetails({ outcome }: { outcome: Outcome }) {
  const { report, incident, merged } = outcome;
  const triage = report.triage;

  if (report.status !== 'processed' || !incident) {
    return (
      <div className="alert alert-warning">
        This report was not added to an incident{report.skipReason ? `: ${report.skipReason}` : '.'}
      </div>
    );
  }

  return (
    <>
      <div className={`alert ${triage?.needsReview ? 'alert-warning' : 'alert-success'}`}>
        {merged === true && (
          <>
            This looks like the same event as incident <strong>#{incident.id}</strong>, so it was added to it. That
            incident now has <strong>{incident.reportCount} reports</strong>.
          </>
        )}
        {merged === false && (
          <>
            A new incident <strong>#{incident.id}</strong> was created
            {incident.reportCount > 1 && <> from this and {incident.reportCount - 1} other report(s) in the same batch</>}.
          </>
        )}
        {merged === null && (
          <>
            It was added to incident <strong>#{incident.id}</strong>, which has{' '}
            <strong>{incident.reportCount} report{incident.reportCount === 1 ? '' : 's'}</strong>.
          </>
        )}
      </div>
      <dl className="result-list">
        <dt>Type</dt>
        <dd>{INCIDENT_TYPE_LABELS[incident.type]}</dd>
        <dt>Severity</dt>
        <dd>
          {incident.severity} - {SEVERITY_LABELS[incident.severity]}
        </dd>
        <dt>Priority score</dt>
        <dd>{Math.round(incident.urgencyScore)} out of 100</dd>
        {triage && (
          <>
            <dt>Classified by</dt>
            <dd>
              {triage.method === 'ai' ? 'AI triage agent' : 'Keyword rules'} ({Math.round(triage.confidence * 100)}%
              sure)
              {triage.needsReview && ' - marked for checking on the dashboard'}
            </dd>
          </>
        )}
      </dl>
    </>
  );
}
