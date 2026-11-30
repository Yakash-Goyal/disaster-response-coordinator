import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { DispatchDecision, HistoryEntry, Incident, Report, Resource, UnitMoved } from '../api/types';
import { clockTime, shortAddress, timeAgo } from '../lib/format';
import { INCIDENT_STATUS_LABELS, INCIDENT_TYPE_LABELS, reportOrigin } from '../lib/labels';
import { ReviewBadge, SeverityBadge } from './Badges';
import { ClassificationReview } from './ClassificationReview';
import { DispatchSection } from './DispatchSection';
import { MergeTool, PrioritySection, ReportsSection } from './IncidentTools';
import './IncidentPanel.css';

interface Props {
  incidentId: number;
  /** Latest version from the live queue (undefined once the incident is resolved). */
  liveIncident: Incident | undefined;
  /** All active incidents (to pick one to merge into, or to name a unit's current job). */
  incidents: Incident[];
  resources: Resource[];
  /** Units driving on the map, by unit id. */
  movement: Record<number, UnitMoved>;
  canDispatch: boolean;
  onClose: () => void;
  onShowRoute: (resourceId: number | null) => void;
}

interface Details {
  incident: Incident;
  reports: Report[];
  history: HistoryEntry[];
}

/** Right-hand panel with everything about one incident. */
export function IncidentPanel({
  incidentId,
  liveIncident,
  incidents,
  resources,
  movement,
  canDispatch,
  onClose,
  onShowRoute,
}: Props) {
  const [details, setDetails] = useState<Details | null>(null);
  const [decisions, setDecisions] = useState<DispatchDecision[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Reload whenever the live version of this incident changes in a way that matters.
  const refreshKey = liveIncident
    ? `${liveIncident.updatedAt}|${liveIncident.reportCount}|${liveIncident.status}|${liveIncident.pendingDecisionId}`
    : 'resolved';

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get<Details>(`/incidents/${incidentId}`),
      api.get<{ decisions: DispatchDecision[] }>(`/dispatch/incidents/${incidentId}/decisions`),
    ])
      .then(([d, dec]) => {
        if (cancelled) return;
        setDetails(d);
        setDecisions(dec.decisions);
        setError(null);
      })
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [incidentId, refreshKey]);

  if (error) {
    return (
      <div className="incident-panel">
        <PanelHeader onClose={onClose} />
        <div className="panel-section alert alert-error">{error}</div>
      </div>
    );
  }
  if (!details) {
    return (
      <div className="incident-panel">
        <PanelHeader onClose={onClose} />
        <div className="page-message">Loading...</div>
      </div>
    );
  }

  const incident = liveIncident ?? details.incident;

  return (
    <div className="incident-panel">
      <PanelHeader onClose={onClose} />

      <section className="panel-section">
        <div className="incident-panel-badges">
          <SeverityBadge severity={incident.severity} />
          <span className="incident-panel-type">{INCIDENT_TYPE_LABELS[incident.type]}</span>
          {incident.needsReview && <ReviewBadge />}
        </div>
        <h2 className="incident-panel-title">{incident.title}</h2>
        <p className="small muted">
          #{incident.id} · {shortAddress(incident.address, 4)}
        </p>
        <p className="small muted">
          First reported {timeAgo(incident.createdAt)} ({clockTime(incident.createdAt)}) ·{' '}
          {incident.reportCount} report{incident.reportCount > 1 ? 's' : ''}
        </p>
        <p className={`incident-panel-status status-${incident.status}`}>{INCIDENT_STATUS_LABELS[incident.status]}</p>
      </section>

      <PrioritySection key={`p-${incident.id}-${incident.updatedAt}`} incident={incident} canEdit={canDispatch} />

      <ClassificationReview key={`${incident.id}-${incident.updatedAt}`} incident={incident} canEdit={canDispatch} />

      <DispatchSection
        incident={incident}
        decisions={decisions}
        resources={resources}
        incidents={incidents}
        movement={movement}
        canDispatch={canDispatch}
        onShowRoute={onShowRoute}
      />

      <ReportsSection
        key={`r-${incident.id}-${incident.reportCount}`}
        incident={incident}
        reports={details.reports}
        canEdit={canDispatch}
        originOf={reportOrigin}
        timeOf={clockTime}
      />

      {canDispatch && incident.status !== 'resolved' && (
        <section className="panel-section">
          <div className="section-title">Same or different event</div>
          <MergeTool incident={incident} incidents={incidents} />
          {incident.assignedUnits.length > 0 && (
            <p className="small muted">Incidents with a unit assigned cannot be merged into another one.</p>
          )}
        </section>
      )}

      {incident.mergedIntoId && (
        <section className="panel-section">
          <p className="small">This incident was merged into incident #{incident.mergedIntoId}.</p>
        </section>
      )}

      <section className="panel-section">
        <div className="section-title">History</div>
        <ol className="history-list">
          {details.history.map((entry) => (
            <li key={entry.id} className={`history-${entry.actorType}`}>
              <div className="small">
                <strong>{entry.actorName}</strong>
                <span className="faint"> · {clockTime(entry.createdAt)}</span>
              </div>
              <p className="small">{entry.summary}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function PanelHeader({ onClose }: { onClose: () => void }) {
  return (
    <div className="incident-panel-header">
      <span className="section-title flush">Incident details</span>
      <button className="btn btn-small" onClick={onClose} aria-label="Close incident details">
        Close
      </button>
    </div>
  );
}
