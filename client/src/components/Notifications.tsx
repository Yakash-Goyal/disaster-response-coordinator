import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppNotification } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useSocket } from '../hooks/SocketContext';
import { clockTime } from '../lib/format';
import './Notifications.css';

const KEEP = 30; // alerts kept in the list

/**
 * IN-APP ALERTS (SRS 4.11), shown on every page:
 *   - the newest urgent alert as a banner under the top bar, until dismissed
 *   - an "Alerts" button with the recent list
 * Commanders and admins get control-room alerts (new severe incidents,
 * decisions needed, units that reached an incident, route problems);
 * a responder gets alerts about their own unit's task.
 */
export function useAlerts() {
  const { socket } = useSocket();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [banner, setBanner] = useState<AppNotification | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!socket) return;
    const onNotification = (n: AppNotification) => {
      setItems((list) => [n, ...list].slice(0, KEEP));
      setUnread((count) => count + 1);
      if (n.level === 'urgent') setBanner(n);
    };
    socket.on('notification', onNotification);
    return () => {
      socket.off('notification', onNotification);
    };
  }, [socket]);

  return {
    items,
    unread,
    banner,
    open,
    toggle: () => {
      setOpen((value) => !value);
      setUnread(0);
    },
    clear: () => setItems([]),
    dismiss: () => setBanner(null),
    /** Opens the alert's incident: the dashboard for the control room, "My unit" for a responder. */
    show: (n: AppNotification) => {
      setOpen(false);
      setBanner(null);
      if (!n.incidentId) return;
      navigate(user?.role === 'responder' ? '/responder' : `/?incident=${n.incidentId}`);
    },
  };
}

type Alerts = ReturnType<typeof useAlerts>;

export function AlertsButton({ alerts }: { alerts: Alerts }) {
  return (
    <div className="alerts">
      <button
        className={`btn btn-small ${alerts.unread ? 'has-unread' : ''}`}
        onClick={alerts.toggle}
        aria-expanded={alerts.open}
      >
        Alerts{alerts.unread > 0 && ` (${alerts.unread})`}
      </button>
      {alerts.open && (
        <div className="alerts-panel" role="dialog" aria-label="Recent alerts">
          <div className="alerts-panel-head">
            <strong>Recent alerts</strong>
            {alerts.items.length > 0 && (
              <button className="btn-link small" onClick={alerts.clear}>
                Clear
              </button>
            )}
          </div>
          {alerts.items.length === 0 ? (
            <p className="small muted alerts-empty">No alerts yet. New ones appear here as they happen.</p>
          ) : (
            <ul className="alerts-list">
              {alerts.items.map((n) => (
                <li key={n.id} className={`alert-item level-${n.level}`}>
                  <button onClick={() => alerts.show(n)} disabled={!n.incidentId}>
                    <span className="alert-item-title">{n.title}</span>
                    <span className="small">{n.message}</span>
                    <span className="small faint">{clockTime(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function AlertBanner({ alerts }: { alerts: Alerts }) {
  const banner = alerts.banner;
  if (!banner) return null;
  return (
    <div className="alert-banner" role="alert">
      <span>
        <strong>{banner.title}.</strong> {banner.message}
      </span>
      <span className="alert-banner-actions">
        {banner.incidentId && (
          <button className="btn btn-small" onClick={() => alerts.show(banner)}>
            Open
          </button>
        )}
        <button className="btn btn-small" onClick={alerts.dismiss}>
          Dismiss
        </button>
      </span>
    </div>
  );
}
