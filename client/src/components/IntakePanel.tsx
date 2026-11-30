import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { BatchStatus, BatchSummary, CrawlerStatus, FeedStatus, Report, SourceStatus } from '../api/types';
import { useNow } from '../hooks/useNow';
import { clockTime, timeAgo } from '../lib/format';
import { REPORT_STATUS_LABELS, SOURCE_STATE_LABELS, reportOrigin } from '../lib/labels';
import { FeedControl } from './FeedControl';
import './IntakePanel.css';

interface Props {
  crawler: CrawlerStatus | null;
  feed: FeedStatus | null;
  batch: BatchStatus | null;
  canControl: boolean;
}

/**
 * Top-left of the dashboard: where reports come from and when they are processed.
 *   - Social media monitoring: the real crawler (Mastodon, Bluesky, Telegram)
 *   - Demo feed: the sample flood posts
 *   - Batches: reports are collected and processed together every minute
 */
export function IntakePanel({ crawler, feed, batch, canControl }: Props) {
  return (
    <div className="intake-panel">
      <CrawlerControl status={crawler} canControl={canControl} />
      <FeedControl status={feed} canControl={canControl} />
      {canControl && <FloodScenarioButton />}
      <BatchInfo status={batch} />
    </div>
  );
}

function CrawlerControl({ status, canControl }: { status: CrawlerStatus | null; canControl: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The source list folds away, so the incident queue below stays in view.
  const [showSources, setShowSources] = useState(false);
  if (!status) return null;

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/feeds/crawler/${status.running ? 'stop' : 'start'}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const anyConfigured = status.sources.some((s) => s.state !== 'not_configured');
  const count = (state: SourceStatus['state']) => status.sources.filter((s) => s.state === state).length;
  const problems = count('error');
  const summary = [
    status.running ? `${count('running')} watching` : `${status.sources.length - count('not_configured')} ready`,
    problems ? `${problems} with a problem` : '',
    count('not_configured') ? `${count('not_configured')} not set up` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="intake-block">
      <div className="intake-head">
        <div>
          <strong>Social media monitoring</strong>
          <div className="small muted">
            {status.running ? 'On' : 'Off'} · {summary} ·{' '}
            <button className="btn-link" onClick={() => setShowSources(!showSources)} aria-expanded={showSources}>
              {showSources ? 'Hide sources' : 'Sources'}
            </button>
          </div>
        </div>
        {canControl && (
          <button className="btn btn-small" onClick={toggle} disabled={busy || (!status.running && !anyConfigured)}>
            {status.running ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </div>
      {error && <div className="small text-danger">{error}</div>}
      {showSources && (
      <ul className="source-list">
        {status.sources.map((source) => (
          <li key={source.key} className={`source-${source.state}`}>
            <div className="source-line">
              <span className="source-name">{source.label}</span>
              <span className="source-state">{SOURCE_STATE_LABELS[source.state]}</span>
              {source.postsQueued > 0 && <span className="small muted">{source.postsQueued} received</span>}
            </div>
            <div className="small muted source-detail">
              {source.state === 'not_configured'
                ? source.setupHint
                : source.state === 'error'
                  ? source.lastError
                  : source.detail}
            </div>
          </li>
        ))}
      </ul>
      )}
      {showSources && <p className="small muted">Only posts from the last {status.maxAgeMinutes} minutes are used.</p>}
    </div>
  );
}

/** One click puts a burst of sample flood reports in the queue (SRS 9 demo scenario). */
function FloodScenarioButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async () => {
    if (!window.confirm('Start the flood scenario? About 36 sample reports from across Chennai arrive at once and are processed with the next batch.')) return;
    setBusy(true);
    setMessage(null);
    try {
      const { queued } = await api.post<{ queued: number }>('/feeds/scenario/flood');
      setMessage(`${queued} sample reports are waiting for the next batch.`);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scenario-row">
      <button className="btn btn-small" onClick={run} disabled={busy}>
        {busy ? 'Starting...' : 'Run flood scenario'}
      </button>
      {message && <span className="small muted">{message}</span>}
    </div>
  );
}

function BatchInfo({ status }: { status: BatchStatus | null }) {
  const now = useNow(1000);
  const [details, setDetails] = useState<BatchSummary | null>(null);
  if (!status) return null;

  const secondsLeft = status.nextBatchAt
    ? Math.max(0, Math.ceil((new Date(status.nextBatchAt).getTime() - now) / 1000))
    : null;
  const last = status.lastBatch;

  return (
    <div className="intake-block">
      <div className="intake-head">
        <div>
          <strong title={`Reports are collected for ${status.windowSeconds} seconds, then processed together.`}>
            Processing every {status.windowSeconds} s
          </strong>
          <div className="small muted">
            {status.processing
              ? 'Processing a batch now...'
              : secondsLeft !== null
                ? `Next batch in ${secondsLeft} s`
                : 'Batches are paused'}
            {' · '}
            {status.waiting} report{status.waiting === 1 ? '' : 's'} waiting
          </div>
        </div>
      </div>
      {last && (
        <p className="small batch-last">
          <span className="muted">Last batch {clockTime(last.finishedAt ?? last.startedAt)}:</span>{' '}
          {last.status === 'failed'
            ? 'failed, its reports went back into the queue.'
            : `${last.reportCount} report${last.reportCount === 1 ? '' : 's'}, ${last.incidentsCreated} new, ` +
              `${last.incidentsUpdated} updated` +
              (last.needsLocation ? `, ${last.needsLocation} need a location` : '') +
              (last.skipped ? `, ${last.skipped} not used` : '') +
              '.'}{' '}
          <button className="btn-link" onClick={() => setDetails(last)}>
            Details
          </button>
        </p>
      )}
      {details && <BatchDetails batch={details} onClose={() => setDetails(null)} />}
    </div>
  );
}

/** Every report of one batch and what happened to it. */
function BatchDetails({ batch, onClose }: { batch: BatchSummary; onClose: () => void }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ reports: Report[] }>(`/batches/${batch.id}`)
      .then((data) => !cancelled && setReports(data.reports))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [batch.id]);

  return (
    <div className="drawer-backdrop">
      <div className="drawer" role="dialog" aria-modal="true">
        <h2 className="drawer-title">Batch #{batch.id}</h2>
        <p className="small muted">
          {clockTime(batch.startedAt)} · {batch.method === 'ai' ? `AI (${batch.aiCalls} call${batch.aiCalls === 1 ? '' : 's'})` : 'Keyword rules'}
        </p>
        <p className="batch-summary">{batch.summary}</p>
        {batch.error && <div className="alert alert-warning small">{batch.error}</div>}
        {error && <div className="alert alert-error small">{error}</div>}
        {!reports && !error && <p className="muted">Loading...</p>}
        {reports && (
          <ul className="batch-reports">
            {reports.map((report) => (
              <li key={report.id}>
                <p>{report.text}</p>
                <p className="small muted">
                  {reportOrigin(report)}
                  {report.reporter && ` · ${report.reporter}`} · {timeAgo(report.reportedAt)}
                </p>
                <p className={`small batch-outcome outcome-${report.status}`}>
                  {REPORT_STATUS_LABELS[report.status]}
                  {report.status === 'processed' && report.incidentId && `: incident #${report.incidentId}`}
                  {report.skipReason && ` · ${report.skipReason}`}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="action-row">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
