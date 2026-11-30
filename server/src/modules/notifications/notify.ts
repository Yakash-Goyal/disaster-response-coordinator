import { broadcast, sendToUser } from '../../realtime/socket';

/**
 * IN-APP NOTIFICATIONS (SRS 4.11)
 *
 * Short alerts pushed live over Socket.IO:
 *   - to the control room (commanders + admins): new severe incidents,
 *     Supervisor escalations, units that reached an incident, route problems;
 *   - to one responder: a new task, a changed route or next stop.
 * They are not stored: whatever is important is also in the audit log.
 */
export interface Notification {
  id: string;
  level: 'urgent' | 'warning' | 'info';
  title: string;
  message: string;
  incidentId?: number;
  createdAt: string;
}

let counter = 0;

function build(input: Omit<Notification, 'id' | 'createdAt'>): Notification {
  counter += 1;
  return { ...input, id: `${Date.now()}-${counter}`, createdAt: new Date().toISOString() };
}

export function notifyControlRoom(input: Omit<Notification, 'id' | 'createdAt'>) {
  broadcast('notification', build(input));
}

export function notifyUser(userId: number, input: Omit<Notification, 'id' | 'createdAt'>) {
  sendToUser(userId, 'notification', build(input));
}
