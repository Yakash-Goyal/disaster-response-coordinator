import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Incident, Resource, TruckOnTrip } from '../api/types';

/**
 * Multi-stop trips (SRS 4.6): a food / water shortage can be added as an extra
 * stop to a supply truck that is already on a food / water trip.
 */
export function AddToTruckTrip({ incident }: { incident: Incident }) {
  const [open, setOpen] = useState(false);
  const [trucks, setTrucks] = useState<TruckOnTrip[] | null>(null);
  const [truck, setTruck] = useState<number | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .get<{ trucks: TruckOnTrip[] }>('/dispatch/trucks-on-trips')
      .then((data) => !cancelled && setTrucks(data.trucks))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (incident.type !== 'supply_shortage' || incident.status !== 'open') return null;

  const add = async () => {
    if (truck === '') return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/dispatch/incidents/${incident.id}/add-stop`, { resourceId: truck });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="tool-block">
      {!open ? (
        <button className="btn-link small tool-link" onClick={() => setOpen(true)}>
          Add to a supply truck's trip
        </button>
      ) : (
        <div className="review-form">
          {error && <div className="alert alert-error small">{error}</div>}
          {trucks && trucks.length === 0 && (
            <p className="small muted">No supply truck is on a food / water trip right now.</p>
          )}
          {trucks && trucks.length > 0 && (
            <div className="field">
              <label htmlFor="trip-truck">Truck already on a food / water trip</label>
              <select id="trip-truck" className="select" value={truck} onChange={(e) => setTruck(e.target.value ? Number(e.target.value) : '')}>
                <option value="">Choose a truck</option>
                {trucks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} {t.name} ({t.stops > 1 ? `${t.stops} stops` : '1 stop'} so far)
                  </option>
                ))}
              </select>
              <span className="hint">The truck finishes its current stop first; the stops after it are put in the best order.</span>
            </div>
          )}
          <div className="review-actions">
            <button className="btn btn-primary btn-small" onClick={add} disabled={busy || truck === ''}>
              Add as extra stop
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
 * Interrupt (SRS 4.6): send a unit that is on its way somewhere else to this
 * (more urgent) incident instead. Its first incident goes back to the queue.
 */
export function RedirectUnit({ incident, resources, incidents }: { incident: Incident; resources: Resource[]; incidents: Incident[] }) {
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (incident.status !== 'open') return null;
  const moving = resources.filter((r) => r.status === 'en_route' && r.assignedIncidentId !== null);
  const titleOf = (id: number | null) => incidents.find((i) => i.id === id)?.title ?? '';

  const redirect = async () => {
    if (unit === '') return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/dispatch/units/${unit}/redirect`, { incidentId: incident.id, reason: reason.trim() || undefined });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="tool-block">
      {!open ? (
        <button className="btn-link small tool-link" onClick={() => setOpen(true)} disabled={moving.length === 0}>
          Redirect a unit that is on its way elsewhere
        </button>
      ) : (
        <div className="review-form">
          {error && <div className="alert alert-error small">{error}</div>}
          <div className="field">
            <label htmlFor="redirect-unit">Unit on its way</label>
            <select id="redirect-unit" className="select" value={unit} onChange={(e) => setUnit(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Choose a unit</option>
              {moving.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} (now going to #{r.assignedIncidentId} {titleOf(r.assignedIncidentId).slice(0, 30)})
                </option>
              ))}
            </select>
            <span className="hint">Its current incident goes back to the queue and waits for another unit.</span>
          </div>
          <div className="field">
            <label htmlFor="redirect-reason">Reason (optional)</label>
            <input id="redirect-reason" className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="review-actions">
            <button className="btn btn-primary btn-small" onClick={redirect} disabled={busy || unit === ''}>
              Redirect here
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
