# Architecture

This document explains how the system is put together and how data flows through it.
Section numbers like "SRS 4.2" refer to the Software Requirements Specification.

---

## 1. Big picture

```
  Report sources                    BACKEND (Node + Express, one process)
  ──────────────            ┌──────────────────────────────────────────────────────────────┐
  Log a report form ──┐     │                                                              │
  Demo feed / flood ──┤     │  queueReport()  ──▶  reports table (status "queued")         │
  scenario            ├────▶│        ▲                    │                                │
  Crawler: Mastodon,  │     │        │                    │ every BATCH_WINDOW_SECONDS (60)│
  Bluesky, Telegram,  │     │        │                    ▼                                │
  Open-Meteo weather ─┘     │        │       ┌──────── SUPERVISOR AGENT (LangGraph) ───┐   │
                            │        │       │ process_batch: TRIAGE AGENT              │   │
                            │        │       │   1 AI call per batch, locate, group,    │   │
                            │        │       │   merge/create incidents (PostGIS)       │   │
                            │        │       │ pick_waiting → recommend_units:          │   │
                            │        │       │   DISPATCH AGENT → ROUTING AGENT ──────────┼──▶ OSRM
                            │        │       │   (one unit per incident, by urgency)    │   │
                            │        │       │ escalate: "Needs your decision" alerts   │   │
                            │        │       └──────────────────────────────────────────┘   │
                            │  REST API (accept / override / status / tools)               │
                            │  Vehicle simulation + re-routing     Socket.IO (live push)   │
                            └──────────┬──────────────────────────────────┬────────────────┘
                                       │                                  │
                            ┌──────────▼──────────────────────────────────▼──────────────┐
                            │                 FRONTEND (React, in the browser)            │
                            │  Dashboard · Log a report · Decision log · Analytics        │
                            │  Resources · Users · Responder phone view                   │
                            └─────────────────────────────────────────────────────────────┘
                                       │
                            ┌──────────▼─────────┐
                            │ PostgreSQL+PostGIS │  (all data, queue, cursors, audit log)
                            └────────────────────┘
```

As the SRS (§3) requires, the frontend talks to the backend in two ways:

- **REST (HTTP + JSON)** to load data and perform actions, e.g. `POST /api/dispatch/decisions/5/accept`
- **WebSockets** (Socket.IO) for the server to **push** changes to every open screen, e.g. `incident:updated`

**Working principle for reports:** nothing is processed one by one. Every source only queues a report; the
batch clock hands the whole queue to the Supervisor Agent every 60 seconds.

---

## 2. Backend layers

Every feature lives in `server/src/modules/<feature>/` and follows the same pattern:

```
HTTP request
   │
   ▼
<feature>.routes.ts   → checks the role, validates input (zod), calls the service
   │
   ▼
<feature>.service.ts  → business rules + SQL queries, writes the audit log,
   │                    broadcasts live updates, announces in-process events
   ▼
PostgreSQL / PostGIS
```

The agents live in `server/src/agents/` (triage, dispatch, routing, supervisor) and are called by the
services and the batch clock.

Cross-cutting pieces:

| File | Job |
|---|---|
| `config/env.ts` | Reads `.env` once and validates it; the server refuses to start with bad config |
| `middleware/auth.ts` | Verifies the JWT on every request, `requireRole(...)` blocks the wrong roles |
| `middleware/validate.ts` | Checks request data against a zod schema and returns a clear 400 message |
| `middleware/errorHandler.ts` | Turns any thrown error into a JSON response; unknown errors become a safe 500 |
| `db/pool.ts` | One shared connection pool; `withTransaction()` for all-or-nothing changes |
| `realtime/socket.ts` | Socket.IO with JWT check on connect; `broadcast()` to the control room, `sendToUser()` |
| `events.ts` | In-process events (`unit:dispatched`, `unit:arrived`, `unit:freed`, `blockage:reported`, `recheck:requested`) so the simulation and the Supervisor react without circular imports |
| `modules/notifications/notify.ts` | In-app alerts (`notification` event) |

---

## 3. Flow 1: reports become incidents (SRS 4.1, 4.2, 4.3)

### 3a. Intake: everything is queued

| Source | File | How |
|---|---|---|
| Log a report form | `modules/reports/reports.routes.ts` | `POST /api/reports` (optional photo via `POST /api/uploads`) |
| Demo feed | `modules/feeds/socialFeed.ts` | one sample post every 5 s |
| Flood scenario | `modules/feeds/floodScenario.ts` | 36 sample reports at once |
| Mastodon | `modules/feeds/sources/mastodon.ts` | public hashtag timelines, `min_id` cursor |
| Bluesky | `modules/feeds/sources/bluesky.ts` | login with an app password, `searchPosts` with `since` |
| Telegram | `modules/feeds/sources/telegram.ts` | bot, long polling `getUpdates` with `offset`; locations and photos |
| Weather | `modules/feeds/sources/weather.ts` | Open-Meteo hourly rain and gusts for 8 localities |

All call `queueReport()` (`modules/reports/reports.service.ts`). The crawler (`modules/feeds/crawler.ts`) keeps
cursors in `crawler_state`, drops posts older than `CRAWL_MAX_AGE_MINUTES`, never polls twice at once, backs off
after errors, and relies on `UNIQUE (platform, external_id)` so a post is never stored twice. It is switched on
and off from the dashboard.

### 3b. The batch (`modules/batches/batch.service.ts → processBatch`)

```
1. Claim every queued report              UPDATE reports SET processing_status='processing', batch_id=...
2. Reposts                                 same text twice in the batch → second one skipped
3. Triage Agent (whole batch)              runBatchTriage → 1 Gemini call (≤ 40 reports per call) | keyword rules
                                           → relevant?, type, severity, confidence, title, reason, place name
4. Relevance and location                  not relevant → skipped (reason kept)
                                           no GPS → place name via Nominatim (Chennai only) | locality list
                                           still unknown → "needs location" (a commander pins it later)
5. Group                                   same type within 500 m = one event ("other" never grouped)
6. Deduplicate each group                  nearest active incident of the same type
                                             ST_DWithin(location, point, 500) AND last report ≤ 60 min ago
   ├─ found     → merge: report_count + n, highest severity, recompute urgency
   └─ not found → create one incident from the group
7. Save outcomes, audit, push              report:updated, incident:updated, batch summary, alerts for severe incidents
```

Batches never overlap (the clock skips a tick while one is running). A failed batch puts its reports back;
at startup, unfinished reports are put back too.

### Urgency score (SRS 4.2, 4.3)

File: `server/src/agents/triage/urgency.ts`

```
score = severity × 15            (max 75)
      + incident-type points      (collapse/fire 15, medical 12, flood 10, supply 6, road/power 5, other 3)
      + 2 × extra reports         (max 10)
      + waiting points            (2 every 10 min without a unit, max 20: urgency aging, every minute)
      + commander change          (-30 .. +30, with a reason)
      kept between 0 and 100
```

The score always comes with a sentence explaining it, e.g.
*"Severity 5 gives 75 pts, incident type gives 10 pts, 2 confirming reports add 4 pts."*

---

## 4. The Triage Agent as a LangGraph graph

File: `server/src/agents/triage/triageGraph.ts`

```
          START
            │
   [classify_with_ai] ──── some reports unanswered ────▶ [classify_with_rules]
            │ all answered   (no key / AI error)                  │
            └─────────────▶ [check_confidence] ◀─────────────────┘
                                    │
                                   END
```

- **State**: `{ items, results, aiCalls, aiError }`.
- **classify_with_ai** (`llmClassifier.ts`): Gemini (`gemini-3.5-flash-lite`) with
  `withStructuredOutput(zodSchema)`, one answer per report `{ ref, relevant, type, severity, confidence, title,
  reason, locality }`. Temperature 0, 90-second limit, 1 retry. Control-room reports and weather alerts are
  always relevant.
- **classify_with_rules** (`ruleClassifier.ts`): keyword matching for the reports the AI did not answer;
  confidence capped at 0.5; relevance = a type keyword or a danger word.
- **check_confidence**: `needsReview = (method is rules) OR (confidence < TRIAGE_REVIEW_THRESHOLD)`.
  This is how the SRS rule "flag low-confidence classifications for human review rather than silently
  guessing" is met.

---

## 5. Flow 2: dispatching a unit (SRS 4.5, 4.6, 4.7, 5)

### Step A: the Supervisor Agent prepares suggestions

File: `server/src/agents/supervisor/supervisorGraph.ts`

```
           START
   (batch) /     \ (re-check: unit sent / freed / redirected, incident split)
 [process_batch]   │
        └──▶ [pick_waiting] ◀──┘      open incidents, most urgent first
                  │
          [recommend_units]           for each: keep a still-valid suggestion, or ask the Dispatch Agent,
                  │                   never using a unit already suggested to a more urgent incident
             [escalate]               alerts for low confidence, high stakes, unit conflict, missing equipment
                  │
                 END
```

At most `SUPERVISOR_MAX_RECOMMENDATIONS` (15) new suggestions per run. Runs never overlap.

### Step B: the Dispatch Agent recommends

File: `server/src/agents/dispatch/dispatchAgent.ts` → `recommendUnits(incident, reserved)`

```
1. What is needed?           requirements.ts: e.g. flood → response team with "water_rescue"
                                              medical severity ≥ 4 → ambulance with "advanced_life_support"
2. Nearest free units        SELECT ... FROM resources
   (PostGIS KNN)              WHERE type = ANY(...) AND status = 'available' AND current_load < capacity
                              ORDER BY location <-> ST_MakePoint(lng, lat)::geography   -- uses GIST index
                              LIMIT 8
3. Capability check          units that carry everything first, then by distance → shortlist of 4
                             (reserved units are left out; one that would rank first is still measured)
4. Real road ETAs            Routing Agent → one OSRM "table" request
5. Score (lower is better)   ETA minutes + 10 per missing capability + 3 × load ratio
6. Explain                   "BOAT-02 recommended: 9 min by road (6.5 km), 2 min faster than BOAT-03.
                              Carries water rescue boat." (+ "BOAT-01 would be 3 min faster, but it is kept
                              for incident #5, which is more urgent.")
```

The result is stored as a **pending** row in `dispatch_decisions` with all candidates (JSON), `requested_by`
(commander / supervisor) and `escalation` reasons. Nothing changes for the unit yet.

### Step C: the commander decides (human in the loop)

File: `server/src/modules/dispatch/dispatch.service.ts` → `decide()`

In **one database transaction**, with row locks (`SELECT ... FOR UPDATE`):

1. the decision must still be `pending`
2. the incident must still be `open`
3. the chosen unit must still be `available` and not retired
4. unit → `en_route`, linked to the incident; incident → `dispatched`; decision → `accepted` or `overridden`

Afterwards: audit log entry, live push, `task:assigned` + alert to the responder, and the in-process event
`unit:dispatched` (simulation starts, Supervisor re-checks).

Other commander actions: **add a stop** to a supply truck's food / water trip (`addTripStop`, stop order by the
OSRM trip service, stored in `unit_stops`), and **redirect** a moving unit to a more urgent incident
(`redirectUnit`, the old incident goes back to the queue).

### Step D: the unit moves (SRS 4.10) and may be re-routed (SRS 4.6)

File: `server/src/modules/simulation/vehicleSim.ts`

- The unit follows its OSRM road path, `SIM_SPEED_FACTOR` (10) × real speed. Every second all moving units'
  positions are saved in one SQL statement and pushed as `unit:moved`.
- On reaching the incident it stops and alerts; **a person confirms arrival**.
- A new or updated "Road blocked" incident triggers `handleBlockage`: for each moving unit whose road ahead
  passes within 200 m, OSRM is asked for up to 3 alternative routes and the fastest one that keeps 200 m from
  every blockage is used (`agents/routing/rerouting.ts`; blockages at the start or destination are ignored).
  OSRM cannot avoid a given point, so if no alternative keeps clear, the commander is alerted.
- After a restart, units on their way continue from their saved position.

### Step E: lifecycle

File: `server/src/modules/incidents/incidents.service.ts` → `updateIncidentStatus()`

| Action (commander, or the unit's responder) | Incident | Unit(s) |
|---|---|---|
| Mark as arrived / "Arrived" | `on_scene` | `on_scene`, position = incident, simulation stops |
| Mark as resolved / "Resolved" | `resolved` | `available`, unlinked; a truck with more stops drives on to the next one |

Other incident tools: change priority, merge, split (`setPriorityAdjustment`, `mergeIncidents`,
`splitIncident`), urgency aging every minute (`applyUrgencyAging`).

---

## 6. Database

Schema: `server/src/db/migrations/001_init.sql`, `002_batches_and_crawler.sql`, `003_end_term.sql`

```
users ───────────────┐ resource_id (responder's unit)
                     ▼
resources ◀───── assigned_incident_id ─────▶ incidents ◀──── incident_id ──── reports ───▶ report_batches
    ▲   ▲                                        ▲  ▲                                 (batch_id)
    │   └──── unit_stops (truck trips) ──────────┘  │ merged_into_id (self)
    │ recommended_resource_id / resource_id         │ incident_id
    └──────────────── dispatch_decisions ───────────┘

audit_log  (actor, action, entity_type + entity_id, summary, details, created_at)
crawler_state  (source → cursor)
```

| Table | Key columns (SRS §7) |
|---|---|
| `reports` | source, platform, external_id (unique per platform), text, location (may be empty until located), image_url, url, reported_at, processing_status, skip_reason, triage, batch_id, incident_id |
| `report_batches` | status, method, report_count, incidents_created, incidents_updated, needs_location, skipped, ai_calls, summary |
| `incidents` | type, severity, urgency_score, urgency_aging, urgency_adjustment, status, location, report_count, confidence, needs_review, merged_into_id, created_at |
| `resources` | type, location, status, capacity, current_load, capabilities[], assigned_incident_id |
| `unit_stops` | resource_id, incident_id, position, status |
| `dispatch_decisions` | incident_id, recommended_resource_id, resource_id, agent_recommendation (JSON), human_action, rationale, requested_by, escalation[], created_at, decided_at |
| `users` | name, email, password_hash, role, resource_id, active |
| `audit_log` | every agent decision and human response, with timestamps |
| `crawler_state` | where each crawler source stopped reading |

**Locations** are `GEOGRAPHY(POINT, 4326)`: GPS coordinates where PostGIS measures in metres. Each location
column has a **GIST index**, so these queries use the index instead of checking every row (the SRS's "proper
geospatial indexing, not naive distance loops"):

- `ST_DWithin(a, b, 500)`: "within 500 m" (deduplication)
- `a <-> b` in `ORDER BY`: "nearest first" (KNN search for the Dispatch Agent)

Allowed values (roles, statuses, types, platforms) are enforced with `CHECK` constraints and mirrored in
`server/src/domain.ts`.

---

## 7. Real-time events

File: `server/src/realtime/socket.ts`

| Event | Sent to | When |
|---|---|---|
| `incident:updated` | control room (commanders + admins) | incident created, merged, reviewed, dispatched, status changed, aged, re-prioritised |
| `resource:updated` | control room | unit added, edited, retired, dispatched, freed |
| `decision:updated` | control room | recommendation created or answered |
| `report:updated` | control room | a report's batch ran, or it was pinned / dismissed / located |
| `batch:status` | control room | report queued, batch started / finished |
| `crawler:status` | control room | monitoring switched, each poll |
| `feed:status` | control room | demo feed started, paused, progressed |
| `unit:moved` | control room + the unit's responder | every second while a unit drives |
| `notification` | control room or one user | alerts |
| `task:assigned` / `task:updated` | the responder linked to the unit | new task / next stop, new route, task finished |

The browser opens one connection after login (`client/src/hooks/SocketContext.tsx`), sending its JWT. The
server rejects connections without a valid token. `useLiveData.ts` loads everything once over REST, then
applies these events; after a reconnect it reloads everything in case something was missed.

---

## 8. Frontend structure

```
App.tsx (routes + role guards, pages loaded on first use)
 └─ Layout (top bar, live indicator, Alerts button, urgent alert banner)
     ├─ DashboardPage
     │   ├─ IntakePanel          social media monitoring, demo feed, flood scenario, batch countdown
     │   ├─ NeedsLocationList    reports without a place; pin on the map or dismiss
     │   ├─ IncidentList         the queue
     │   ├─ MapView              Leaflet map, moving units, route line
     │   └─ IncidentPanel        details of the selected incident (in the address: /?incident=12)
     │       ├─ PrioritySection, ClassificationReview
     │       ├─ DispatchSection  suggestion / send / override / ETA / arrived / resolved
     │       │   └─ AddToTruckTrip, RedirectUnit
     │       └─ ReportsSection (photos, split), MergeTool
     │      (or ResourcePanel when nothing is selected)
     ├─ NewReportPage            form + photo + LocationPicker + address search; waits for the batch result
     ├─ DecisionLogPage          audit trail with filters
     ├─ AnalyticsPage            after-action figures
     ├─ ResourcesPage            table + ResourceForm drawer (admin)
     ├─ UsersPage                accounts (admin)
     └─ ResponderPage            task, route map, stops, reports, Arrived / Resolved (phone)
```

During development, Vite (port 5173) forwards `/api`, `/uploads` and `/socket.io` to the backend (port 4000),
so the browser only talks to one address (`client/vite.config.ts`). In production (`npm run build`,
`npm start`) the backend serves the built app itself on port 4000.

---

## 9. Security measures

- Passwords stored as **bcrypt** hashes, never in plain text.
- **JWT** on every API request and on the WebSocket connection; tokens expire (`JWT_EXPIRES_IN`, 12 h). The account
  is re-read from the database on each request, so an admin switching it off or changing its role applies at once.
  Switched-off accounts cannot log in and lose their session on the next page load.
- **Role checks on the server** (`requireRole`), not just hidden buttons. For example, an admin calling the
  dispatch API gets `403`; a responder can only change their own unit's task.
- **Input validation** with zod on every endpoint, plus `CHECK` constraints in the database.
- **Uploads**: images only, size limit, random names; reports only accept our own upload addresses.
- **Parameterised SQL** (`$1, $2...`) everywhere, which prevents SQL injection.
- `helmet` security headers with a content security policy (own files + OpenStreetMap tiles), CORS limited
  to the client's address.
- Same error message for "wrong email" and "wrong password", so emails cannot be probed.

---

## 10. SRS → code map

| SRS section | Where |
|---|---|
| 2 User roles | `middleware/auth.ts`, `modules/users/`, `client/src/App.tsx` |
| 3 REST + WebSockets | `app.ts`, `realtime/socket.ts` |
| 4.1 Report ingestion (form, social media, weather) | `modules/reports/`, `modules/feeds/` (crawler, sources, demo feed, flood scenario), `modules/uploads/` |
| 4.1 Deduplication | `modules/batches/batch.service.ts` (`groupReports`, `attachGroup`) |
| 4.2 Triage Agent | `agents/triage/` |
| 4.3 Incident queue, aging, re-prioritise, merge/split | `incidents.service.ts`, `client/src/components/IncidentList.tsx`, `IncidentTools.tsx` |
| 4.4 Resource inventory | `modules/resources/`, `client/src/pages/ResourcesPage.tsx` |
| 4.5 Dispatch Agent | `agents/dispatch/`, `modules/dispatch/` |
| 4.6 Routing Agent, multi-stop, re-routing | `agents/routing/`, `dispatch.service.ts` (`addTripStop`, `redirectUnit`), `modules/simulation/vehicleSim.ts` |
| 4.7 Supervisor Agent, audit log | `agents/supervisor/supervisorGraph.ts`, `modules/audit/` |
| 4.8 Command dashboard, decision log | `client/src/pages/DashboardPage.tsx`, `DecisionLogPage.tsx` |
| 4.9 Responder view | `modules/responder/`, `client/src/pages/ResponderPage.tsx` |
| 4.10 Vehicle simulation | `modules/simulation/vehicleSim.ts` |
| 4.11 Notifications | `modules/notifications/notify.ts`, `client/src/components/Notifications.tsx` |
| 4.12 Analytics | `modules/analytics/`, `client/src/pages/AnalyticsPage.tsx` |
| 5 Explainability | `urgency.ts` reason, triage `reason`, dispatch `rationale`, batch `summary` |
| 5 Human override | `dispatch.service.ts → decide()` |
| 5 Geospatial indexing | GIST indexes in `001_init.sql`, `ST_DWithin` and `<->` queries |
| 9 Demo scenario | `data/floodScenario.ts`, `modules/feeds/floodScenario.ts` |
