import { useCallback, useEffect, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import { api } from '../api/client';
import type { Resource, ResponderTask, UnitMoved } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { SeverityBadge, StatusBadge } from '../components/Badges';
import { useSocket } from '../hooks/SocketContext';
import { clockTime, km, minutes, shortAddress } from '../lib/format';
import { INCIDENT_STATUS_LABELS, INCIDENT_TYPE_LABELS, RESOURCE_TYPE_LABELS, reportOrigin } from '../lib/labels';
import { SEVERITY_COLORS, unitIcon } from '../lib/mapStyle';
import './ResponderPage.css';

/**
 * FIELD RESPONDER VIEW (SRS 4.9), made for a phone.
 * Shows the responder's unit and its current task: the incident, what people
 * reported, the road route on a map (the unit moves live), the stops of a
 * supply truck's trip, and big buttons to report "Arrived" and "Resolved",
 * which update the control room at once.
 */
export function ResponderPage() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const [unit, setUnit] = useState<Resource | null>(null);
  const [task, setTask] = useState<ResponderTask | null>(null);
  const [moved, setMoved] = useState<UnitMoved | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ resource: Resource; task: ResponderTask | null }>('/responder/task');
      setUnit(data.resource);
      setTask(data.task);
      setMoved(null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: a new task or a change to it reloads the page; positions move the marker.
  useEffect(() => {
    if (!socket) return;
    const reload = () => void load();
    const onMoved = (m: UnitMoved) => setMoved(m);
    socket.on('task:assigned', reload);
    socket.on('task:updated', reload);
    socket.on('unit:moved', onMoved);
    return () => {
      socket.off('task:assigned', reload);
      socket.off('task:updated', reload);
      socket.off('unit:moved', onMoved);
    };
  }, [socket, load]);

  const report = async (status: 'on_scene' | 'resolved') => {
    if (status === 'resolved' && !window.confirm('Is the work here finished? The control room will see this incident as resolved.')) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/responder/status', { status });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="page-message">Loading...</div>;

  const incident = task?.incident ?? null;
  const position = moved && moved.incidentId === incident?.id ? { lat: moved.lat, lng: moved.lng } : unit;

  return (
    <div className="responder-page">
      <h1>Hello, {user?.name.split(' ')[0]}</h1>

      {error && <div className="alert alert-error">{error}</div>}

      {unit && (
        <div className="card card-body responder-unit">
          <div className="small muted">Your unit</div>
          <div className="responder-unit-name">
            <strong>{unit.code}</strong> {unit.name}
          </div>
          <div className="responder-unit-meta">
            <span className="small muted">{RESOURCE_TYPE_LABELS[unit.type]}</span>
            <StatusBadge status={unit.status} />
          </div>
        </div>
      )}

      {unit && !incident && (
        <div className="card card-body responder-idle">
          <p>No task assigned at the moment.</p>
          <p className="small muted">When the control room sends your unit, the task appears here by itself.</p>
        </div>
      )}

      {incident && task && (
        <>
          <div className="card card-body responder-task">
            <div className="small muted">Your task</div>
            <div className="responder-task-badges">
              <SeverityBadge severity={incident.severity} />
              <strong>{INCIDENT_TYPE_LABELS[incident.type]}</strong>
            </div>
            <h2>{incident.title}</h2>
            <p className="small muted">
              #{incident.id} · {shortAddress(incident.address, 4)}
            </p>

            <ol className="responder-steps">
              <li className="is-done">On the way</li>
              <li className={incident.status === 'on_scene' ? 'is-done' : ''}>On scene</li>
              <li>Resolved</li>
            </ol>

            {incident.status === 'dispatched' && moved && moved.incidentId === incident.id && (
              <p className="responder-eta">
                {moved.remainingMeters > 0
                  ? `About ${minutes(moved.remainingSeconds)} away · ${km(moved.remainingMeters)}`
                  : 'You have reached the incident.'}
              </p>
            )}

            <div className="responder-actions">
              {incident.status === 'dispatched' && (
                <button className="btn btn-primary btn-big" onClick={() => report('on_scene')} disabled={busy}>
                  Arrived
                </button>
              )}
              {incident.status === 'on_scene' && (
                <button className="btn btn-primary btn-big" onClick={() => report('resolved')} disabled={busy}>
                  Resolved
                </button>
              )}
            </div>
            <p className="small muted">Status now: {INCIDENT_STATUS_LABELS[incident.status]}</p>
          </div>

          <div className="responder-map">
            <MapContainer center={[incident.lat, incident.lng]} zoom={13} style={{ height: '100%', width: '100%' }}>
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              {task.route && task.route.length > 1 && (
                <Polyline positions={task.route} pathOptions={{ color: '#1f4fa8', weight: 5, opacity: 0.75 }} />
              )}
              <CircleMarker
                center={[incident.lat, incident.lng]}
                radius={11}
                pathOptions={{ color: '#ffffff', weight: 2, fillColor: SEVERITY_COLORS[incident.severity], fillOpacity: 0.95 }}
              />
              {unit && position && <Marker position={[position.lat, position.lng]} icon={unitIcon(unit)} />}
              <FitRoute route={task.route} />
            </MapContainer>
          </div>

          {task.stops.length > 1 && (
            <div className="card card-body">
              <div className="section-title">Stops on this trip</div>
              <ol className="responder-stops">
                {task.stops.map((stop) => (
                  <li key={stop.incidentId} className={stop.incidentId === incident.id ? 'is-current' : ''}>
                    <strong>#{stop.incidentId}</strong> {stop.title}
                    <div className="small muted">{shortAddress(stop.address, 3)}</div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="card card-body">
            <div className="section-title">What people reported ({task.reports.length})</div>
            <ul className="responder-reports">
              {task.reports.map((r) => (
                <li key={r.id}>
                  <p>{r.text}</p>
                  {r.imageUrl && (
                    <a href={r.imageUrl} target="_blank" rel="noreferrer">
                      <img src={r.imageUrl} alt="Photo sent with the report" />
                    </a>
                  )}
                  <p className="small muted">
                    {reportOrigin(r)}
                    {r.reporter && ` · ${r.reporter}`} · {clockTime(r.reportedAt)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

/** Zooms the map so the whole route fits, once per route. */
function FitRoute({ route }: { route: [number, number][] | null }) {
  const map = useMap();
  // The route only changes when the task is reloaded (new task, new route), not when the unit moves.
  useEffect(() => {
    if (route && route.length > 1) map.fitBounds(route, { padding: [24, 24] });
  }, [map, route]);
  return null;
}
