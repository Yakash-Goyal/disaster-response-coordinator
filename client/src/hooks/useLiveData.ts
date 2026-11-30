import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type {
  BatchStatus,
  CrawlerStatus,
  FeedStatus,
  Incident,
  Report,
  ReportUpdate,
  Resource,
  UnitMoved,
} from '../api/types';
import { useSocket } from './SocketContext';

/** Same order as the server: most urgent first, then oldest first. */
function sortQueue(list: Incident[]): Incident[] {
  return [...list].sort(
    (a, b) => b.urgencyScore - a.urgencyScore || a.createdAt.localeCompare(b.createdAt),
  );
}

function upsert<T extends { id: number }>(list: T[], item: T): T[] {
  const index = list.findIndex((x) => x.id === item.id);
  if (index === -1) return [...list, item];
  const copy = [...list];
  copy[index] = item;
  return copy;
}

/**
 * Loads the active incidents, resources, intake status (demo feed, crawler,
 * batches) and the reports that need a location once, then keeps them up to
 * date from live socket events. After a reconnect it reloads everything, in
 * case updates were missed while offline.
 */
export function useLiveData() {
  const { socket, connected } = useSocket();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [feed, setFeed] = useState<FeedStatus | null>(null);
  const [crawler, setCrawler] = useState<CrawlerStatus | null>(null);
  const [batch, setBatch] = useState<BatchStatus | null>(null);
  const [needsLocation, setNeedsLocation] = useState<Report[]>([]);
  // Units driving on the map (vehicle simulation): remaining distance and time, by unit id
  const [movement, setMovement] = useState<Record<number, UnitMoved>>({});
  const [triageMode, setTriageMode] = useState<'ai' | 'rules' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [inc, res, fd, cr, bt, nl, sys] = await Promise.all([
        api.get<{ incidents: Incident[] }>('/incidents'),
        api.get<{ resources: Resource[] }>('/resources'),
        api.get<{ status: FeedStatus }>('/feeds/social'),
        api.get<{ status: CrawlerStatus }>('/feeds/crawler'),
        api.get<{ status: BatchStatus }>('/batches/status'),
        api.get<{ reports: Report[] }>('/reports/needs-location'),
        api.get<{ triageMode: 'ai' | 'rules' }>('/system'),
      ]);
      setIncidents(sortQueue(inc.incidents));
      setResources(res.resources);
      setFeed(fd.status);
      setCrawler(cr.status);
      setBatch(bt.status);
      setNeedsLocation(nl.reports);
      setTriageMode(sys.triageMode);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load once when the screen opens...
  useEffect(() => {
    void reload();
  }, [reload]);

  // ...and again whenever the live connection comes back after a drop.
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connected && wasConnected.current) void reload();
    if (connected) wasConnected.current = true;
  }, [connected, reload]);

  useEffect(() => {
    if (!socket) return;
    const onIncident = (incident: Incident) =>
      setIncidents((list) =>
        incident.status === 'resolved'
          ? list.filter((i) => i.id !== incident.id)
          : sortQueue(upsert(list, incident)),
      );
    const onResource = (resource: Resource) =>
      setResources((list) =>
        resource.retiredAt ? list.filter((r) => r.id !== resource.id) : upsert(list, resource),
      );
    // A report enters the "Needs a location" list, or leaves it once pinned / dismissed / processed.
    const onReport = ({ report }: ReportUpdate) =>
      setNeedsLocation((list) =>
        report.status === 'needs_location'
          ? upsert(list, report).sort((a, b) => a.reportedAt.localeCompare(b.reportedAt))
          : list.filter((r) => r.id !== report.id),
      );
    // A moving unit: new position every second; forgotten once it has a new status.
    const onMoved = (m: UnitMoved) => {
      setResources((list) => list.map((r) => (r.id === m.resourceId ? { ...r, lat: m.lat, lng: m.lng } : r)));
      setMovement((all) => ({ ...all, [m.resourceId]: m }));
    };
    const onResourceStatus = (resource: Resource) =>
      resource.status !== 'en_route' &&
      setMovement((all) => {
        const rest = { ...all };
        delete rest[resource.id];
        return rest;
      });
    socket.on('incident:updated', onIncident);
    socket.on('unit:moved', onMoved);
    socket.on('resource:updated', onResourceStatus);
    socket.on('resource:updated', onResource);
    socket.on('report:updated', onReport);
    socket.on('feed:status', setFeed);
    socket.on('crawler:status', setCrawler);
    socket.on('batch:status', setBatch);
    return () => {
      socket.off('incident:updated', onIncident);
      socket.off('unit:moved', onMoved);
      socket.off('resource:updated', onResourceStatus);
      socket.off('resource:updated', onResource);
      socket.off('report:updated', onReport);
      socket.off('feed:status', setFeed);
      socket.off('crawler:status', setCrawler);
      socket.off('batch:status', setBatch);
    };
  }, [socket]);

  return { incidents, resources, feed, crawler, batch, needsLocation, movement, triageMode, loading, error, reload };
}
