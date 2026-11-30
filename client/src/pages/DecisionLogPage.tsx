import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { AuditEntry } from '../api/types';
import './DecisionLogPage.css';

const PAGE = 50;

/** Action names start with an area, e.g. "dispatch.accepted". These are the areas, in everyday words. */
const AREAS: { value: string; label: string }[] = [
  { value: '', label: 'Everything' },
  { value: 'dispatch', label: 'Sending units' },
  { value: 'supervisor', label: 'Supervisor agent' },
  { value: 'incident', label: 'Incidents' },
  { value: 'report', label: 'Reports' },
  { value: 'batch', label: 'Batches' },
  { value: 'unit', label: 'Unit movement' },
  { value: 'feed', label: 'Demo feed and scenario' },
  { value: 'crawler', label: 'Social media monitoring' },
  { value: 'resource', label: 'Resources' },
  { value: 'user', label: 'User accounts' },
];

const WHO_LABELS: Record<AuditEntry['actorType'], string> = {
  agent: 'Agent',
  human: 'Person',
  system: 'System',
};

/**
 * DECISION LOG (SRS 4.8): every agent decision and every human action, newest
 * first, from the audit trail. Nothing here can be changed or deleted.
 */
export function DecisionLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [who, setWho] = useState<'' | AuditEntry['actorType']>('');
  const [area, setArea] = useState('');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (beforeId?: number) => {
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (who) params.set('actorType', who);
      if (area) params.set('area', area);
      if (appliedSearch) params.set('search', appliedSearch);
      if (beforeId) params.set('beforeId', String(beforeId));
      const data = await api.get<{ entries: AuditEntry[] }>(`/audit?${params}`);
      setHasMore(data.entries.length === PAGE);
      return data.entries;
    },
    [who, area, appliedSearch],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setEntries(await fetchPage());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const loadOlder = async () => {
    try {
      const older = await fetchPage(entries[entries.length - 1]?.id);
      setEntries((list) => [...list, ...older]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const applySearch = (event: FormEvent) => {
    event.preventDefault();
    setAppliedSearch(search.trim());
  };

  return (
    <div className="log-page">
      <div className="log-header">
        <div>
          <h1>Decision log</h1>
          <p className="muted">Every decision by the agents and every action by people, newest first.</p>
        </div>
        <button className="btn" onClick={() => void reload()} disabled={loading}>
          Refresh
        </button>
      </div>

      <form className="log-filters" onSubmit={applySearch}>
        <select className="select" value={who} onChange={(e) => setWho(e.target.value as typeof who)} aria-label="Who">
          <option value="">Agents, people and system</option>
          <option value="agent">Agents only</option>
          <option value="human">People only</option>
          <option value="system">System only</option>
        </select>
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area">
          {AREAS.map((a) => (
            <option key={a.value} value={a.value}>
              {a.label}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder="Search, e.g. AMB-04 or a name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="btn" type="submit">
          Search
        </button>
      </form>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card log-table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What happened</th>
              <th>About</th>
            </tr>
          </thead>
          <tbody>
            {!loading && entries.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  Nothing matches these filters.
                </td>
              </tr>
            )}
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td className="log-when">
                  {new Date(entry.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{' '}
                  {new Date(entry.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                </td>
                <td>
                  <span className={`log-who who-${entry.actorType}`}>{entry.actorName}</span>
                  <div className="small faint">{WHO_LABELS[entry.actorType]}</div>
                </td>
                <td>{entry.summary}</td>
                <td className="small">
                  {entry.entityType === 'incident' && entry.entityId ? (
                    <Link to={`/?incident=${entry.entityId}`}>Incident #{entry.entityId}</Link>
                  ) : entry.entityType && entry.entityId ? (
                    `${entry.entityType.replace('_', ' ')} #${entry.entityId}`
                  ) : (
                    '-'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <div className="log-more">
          <button className="btn" onClick={loadOlder}>
            Load older entries
          </button>
        </div>
      )}
    </div>
  );
}
