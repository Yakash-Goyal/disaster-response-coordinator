/**
 * Shapes of the data the API returns. They mirror the server's types
 * (server/src/domain.ts and the *.service.ts files).
 */

export type UserRole = 'commander' | 'responder' | 'admin';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  resourceId: number | null;
}

export type ResourceType = 'ambulance' | 'supply_truck' | 'personnel' | 'shelter';
export type ResourceStatus = 'available' | 'en_route' | 'on_scene' | 'out_of_service';

export interface Resource {
  id: number;
  code: string;
  name: string;
  type: ResourceType;
  status: ResourceStatus;
  lat: number;
  lng: number;
  homeBase: string;
  capacity: number;
  currentLoad: number;
  capabilities: string[];
  assignedIncidentId: number | null;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type IncidentType =
  | 'flood'
  | 'fire'
  | 'structural_collapse'
  | 'medical'
  | 'road_blockage'
  | 'power_outage'
  | 'supply_shortage'
  | 'other';

export type IncidentStatus = 'open' | 'dispatched' | 'on_scene' | 'resolved';

export interface AssignedUnit {
  id: number;
  code: string;
  name: string;
  type: ResourceType;
  status: ResourceStatus;
  /** false = this incident is a later stop of a supply truck's trip. */
  isCurrentStop: boolean;
  /** Place of this incident among the truck's remaining stops (1 = next), or null for a normal job. */
  stopPosition: number | null;
  stopCount: number;
}

export type EscalationReason = 'low_confidence' | 'high_stakes' | 'unit_conflict' | 'missing_equipment';

export interface Incident {
  id: number;
  title: string;
  type: IncidentType;
  severity: number;
  urgencyScore: number;
  urgencyReason: string;
  urgencyAging: number;
  urgencyAdjustment: number;
  urgencyAdjustmentReason: string | null;
  status: IncidentStatus;
  lat: number;
  lng: number;
  address: string | null;
  reportCount: number;
  confidence: number;
  needsReview: boolean;
  classifiedBy: 'ai' | 'rules' | 'commander';
  triageReason: string;
  createdAt: string;
  updatedAt: string;
  lastReportAt: string;
  dispatchedAt: string | null;
  resolvedAt: string | null;
  mergedIntoId: number | null;
  assignedUnits: AssignedUnit[];
  pendingDecisionId: number | null;
  /** Why the waiting recommendation needs the commander (Supervisor escalation). */
  pendingEscalation: EscalationReason[] | null;
}

export type ReportSource = 'manual' | 'social_media' | 'weather_api';
export type ReportPlatform = 'mock' | 'mastodon' | 'bluesky' | 'telegram' | 'open_meteo';
export type ReportStatus = 'queued' | 'processing' | 'processed' | 'needs_location' | 'skipped';

/** The Triage Agent's classification of one report, as stored with the report. */
export interface ReportTriage {
  type: IncidentType;
  severity: number;
  confidence: number;
  title: string;
  reason: string;
  relevant: boolean;
  locality: string;
  method: 'ai' | 'rules';
  needsReview: boolean;
}

export interface Report {
  id: number;
  source: ReportSource;
  platform: ReportPlatform | null;
  text: string;
  address: string | null;
  reporter: string | null;
  url: string | null;
  imageUrl: string | null;
  reportedAt: string;
  lat: number | null; // unknown for most social media posts until located
  lng: number | null;
  status: ReportStatus;
  skipReason: string | null;
  triage: ReportTriage | null;
  incidentId: number | null;
  batchId: number | null;
}

/** Pushed live whenever a report changes (e.g. after its batch ran). */
export interface ReportUpdate {
  report: Report;
  incident?: Incident | null;
  merged?: boolean | null;
}

export type SourceState = 'off' | 'running' | 'error' | 'not_configured';

export interface SourceStatus {
  key: 'mastodon' | 'bluesky' | 'telegram' | 'weather';
  label: string;
  state: SourceState;
  detail: string;
  setupHint: string | null;
  lastCheckAt: string | null;
  lastError: string | null;
  postsQueued: number;
  postsTooOld: number;
}

export interface CrawlerStatus {
  running: boolean;
  maxAgeMinutes: number;
  sources: SourceStatus[];
}

export interface BatchSummary {
  id: number;
  status: 'processing' | 'done' | 'failed';
  method: 'ai' | 'rules' | null;
  reportCount: number;
  incidentsCreated: number;
  incidentsUpdated: number;
  needsLocation: number;
  skipped: number;
  aiCalls: number;
  summary: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface BatchStatus {
  windowSeconds: number;
  nextBatchAt: string | null;
  processing: boolean;
  waiting: number;
  lastBatch: BatchSummary | null;
}

export interface HistoryEntry {
  id: number;
  actorType: 'agent' | 'human' | 'system';
  actorName: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface Candidate {
  resourceId: number;
  code: string;
  name: string;
  type: ResourceType;
  lat: number;
  lng: number;
  straightLineMeters: number;
  etaSeconds: number;
  roadMeters: number;
  etaSource: 'osrm' | 'estimate';
  matchedCapabilities: string[];
  missingCapabilities: string[];
  loadRatio: number;
  score: number;
}

export interface DispatchDecision {
  id: number;
  incidentId: number;
  recommendedResourceId: number;
  resourceId: number | null;
  recommendation: { requirement: { types: ResourceType[]; capabilities: string[] }; candidates: Candidate[] };
  rationale: string;
  humanAction: 'pending' | 'accepted' | 'overridden' | 'superseded';
  overrideReason: string | null;
  decidedByName: string | null;
  requestedBy: 'commander' | 'supervisor';
  escalation: EscalationReason[];
  createdAt: string;
  decidedAt: string | null;
}

export interface FeedStatus {
  running: boolean;
  posted: number;
  total: number;
  intervalSeconds: number;
}

export interface Route {
  durationSeconds: number;
  distanceMeters: number;
  source: 'osrm' | 'estimate';
  path: [number, number][];
}

/** A live alert (SRS 4.11). */
export interface AppNotification {
  id: string;
  level: 'urgent' | 'warning' | 'info';
  title: string;
  message: string;
  incidentId?: number;
  createdAt: string;
}

/** Pushed every second for each unit driving on the map (vehicle simulation). */
export interface UnitMoved {
  resourceId: number;
  incidentId: number;
  lat: number;
  lng: number;
  remainingMeters: number;
  remainingSeconds: number;
}

/** A supply truck on a food / water trip that can take an extra stop. */
export interface TruckOnTrip {
  id: number;
  code: string;
  name: string;
  status: ResourceStatus;
  assignedIncidentId: number;
  stops: number;
  lat: number;
  lng: number;
}

export interface TripStop {
  incidentId: number;
  title: string;
  address: string | null;
  status: IncidentStatus;
}

/** The responder's current job (GET /api/responder/task). */
export interface ResponderTask {
  incident: Incident;
  reports: Report[];
  route: [number, number][] | null;
  stops: TripStop[];
}

export interface ManagedUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  resourceId: number | null;
  resourceCode: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: number;
  actorType: 'agent' | 'human' | 'system';
  actorName: string;
  action: string;
  entityType: string | null;
  entityId: number | null;
  summary: string;
  createdAt: string;
}
