# API reference

Base URL during development: `http://localhost:4000/api` (the web app reaches it through `/api`). In
production (`npm start`) the web app and the API share `http://localhost:4000`.

- All bodies are JSON, except the photo upload (multipart form).
- Every endpoint except `/health` and `/auth/login` needs the header `Authorization: Bearer <token>`.
- Errors always look like `{ "error": "Readable message" }` with a matching HTTP status:
  `400` invalid input, `401` not logged in / session expired, `403` wrong role or switched-off account,
  `404` not found, `409` conflict (e.g. unit no longer available), `502` address lookup unavailable,
  `500` unexpected server error.

Roles: **C** = commander, **A** = admin, **R** = responder.

---

## Auth

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| POST | `/auth/login` | public | `{ email, password }` | `{ token, user }` (403 if the account is switched off) |
| GET | `/auth/me` | any | | `{ user }` |

## System

| Method | Path | Roles | Returns |
|---|---|---|---|
| GET | `/health` | public | `{ ok: true }` |
| GET | `/system` | any | `{ triageMode: "ai" \| "rules", aiModel }` |

## Reports (queued, then processed in batches)

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| POST | `/reports` | C, A | `{ text (10–2000 chars), lat, lng, address?, reporter?, imageUrl? }` | `201 { reportId, status: "queued", nextBatchAt }` |
| GET | `/reports/recent` | C, A | | `{ reports }` (latest 30, all channels) |
| GET | `/reports/needs-location` | C, A | | `{ reports }` relevant reports without a location, oldest first |
| GET | `/reports/:id` | C, A | | `{ report }` |
| POST | `/reports/:id/location` | C | `{ lat, lng, address? }` | `{ report }` (back in the queue; 409 if no longer waiting) |
| POST | `/reports/:id/dismiss` | C | | `{ report }` (skipped, "Dismissed by a commander.") |

`imageUrl` must be an address returned by `POST /uploads`. A report is processed with the next batch; the
result arrives live as `report:updated`.

Report fields: `id, source ("manual" | "social_media" | "weather_api"), platform ("mock" | "mastodon" |
"bluesky" | "telegram" | "open_meteo" | null), text, address, reporter, url, imageUrl, reportedAt, lat, lng
(null until located), status ("queued" | "processing" | "processed" | "needs_location" | "skipped"),
skipReason, triage, incidentId, batchId`.

## Photo upload

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| POST | `/uploads` | C, A | multipart form, field `image` (JPG, PNG or WebP, up to `UPLOAD_MAX_MB`) | `201 { url: "/uploads/<32 hex>.jpg" }` |

Photos are served at `/uploads/<name>` (outside `/api`).

## Batches

| Method | Path | Roles | Returns |
|---|---|---|---|
| GET | `/batches/status` | C, A | `{ status: { windowSeconds, nextBatchAt, processing, waiting, lastBatch } }` |
| GET | `/batches` | C, A | `{ batches }` latest 20, newest first |
| GET | `/batches/:id` | C, A | `{ batch, reports }` every report of the batch with its outcome |

Batch fields: `id, status ("processing" | "done" | "failed"), method ("ai" | "rules"), reportCount,
incidentsCreated, incidentsUpdated, needsLocation, skipped, aiCalls, summary, error, startedAt, finishedAt`.

## Incidents

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| GET | `/incidents` | C, A | | `{ incidents }`: active queue, most urgent first |
| GET | `/incidents?view=resolved` | C, A | | `{ incidents }`: last 50 resolved |
| GET | `/incidents/:id` | C, A | | `{ incident, reports, history }` |
| PUT | `/incidents/:id/classification` | C | `{ type, severity }` | `{ incident }` (commander review) |
| PUT | `/incidents/:id/priority` | C | `{ adjustment: -30..30, reason? }` | `{ incident }` (manual re-prioritisation) |
| POST | `/incidents/:id/status` | C | `{ status: "on_scene" \| "resolved" }` | `{ incident }` (resolving an open incident closes it without a unit) |
| POST | `/incidents/:id/merge` | C | `{ intoId }` | `{ incident }` the target; this incident is closed (only without a unit) |
| POST | `/incidents/:id/split` | C | `{ reportIds }` | `{ incident }` the new incident (at least one report must stay) |

Incident fields: `id, title, type, severity (1–5), urgencyScore (0–100), urgencyReason, urgencyAging,
urgencyAdjustment, urgencyAdjustmentReason, status, lat, lng, address, reportCount, confidence (0–1),
needsReview, classifiedBy ("ai" | "rules" | "commander"), triageReason, createdAt, updatedAt, lastReportAt,
dispatchedAt, resolvedAt, mergedIntoId, assignedUnits[] (id, code, name, type, status, isCurrentStop,
stopPosition, stopCount), pendingDecisionId, pendingEscalation`.

## Dispatch

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| POST | `/dispatch/incidents/:id/recommend` | C | | `{ decision, message }`: `decision` is `null` with a `message` if no unit is free |
| GET | `/dispatch/incidents/:id/decisions` | C, A | | `{ decisions }` newest first |
| POST | `/dispatch/decisions/:id/accept` | C | | `{ decision }` |
| POST | `/dispatch/decisions/:id/override` | C | `{ resourceId, reason? }` | `{ decision }` |
| GET | `/dispatch/trucks-on-trips` | C, A | | `{ trucks }` supply trucks on a food / water trip |
| POST | `/dispatch/incidents/:id/add-stop` | C | `{ resourceId }` | `{ incident }` (multi-stop trip, food / water shortages only) |
| POST | `/dispatch/units/:id/redirect` | C | `{ incidentId, reason? }` | `{ incident }` the new incident; the old one goes back to the queue |
| GET | `/dispatch/route?resourceId=&incidentId=` | C, A | | `{ route: { path, source, durationSeconds, distanceMeters } }` (for a moving unit: the road ahead) |

Decision fields: `id, incidentId, recommendedResourceId, resourceId, recommendation { requirement,
candidates[] }, rationale, humanAction ("pending" | "accepted" | "overridden" | "superseded"),
overrideReason, decidedByName, requestedBy ("commander" | "supervisor"), escalation[] ("low_confidence" |
"high_stakes" | "unit_conflict" | "missing_equipment"), createdAt, decidedAt`.

Each candidate: `resourceId, code, name, type, lat, lng, straightLineMeters, etaSeconds, roadMeters,
etaSource ("osrm" | "estimate"), matchedCapabilities, missingCapabilities, loadRatio, score`.

## Responder

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| GET | `/responder/task` | R | | `{ resource, task: { incident, reports, route, stops } \| null }` |
| POST | `/responder/status` | R | `{ status: "on_scene" \| "resolved" }` | `{ incident }` (own unit's current incident; "resolved" only after "on_scene") |

## Resources

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| GET | `/resources` | C, A | `?includeRetired=true` optional | `{ resources }` |
| GET | `/resources/summary` | C, A | | `{ summary: [{ type, status, count }] }` |
| GET | `/resources/:id` | C, A, R (own unit only) | | `{ resource }` |
| POST | `/resources` | A | resource body | `{ resource }` |
| PUT | `/resources/:id` | A | resource body | `{ resource }` |
| POST | `/resources/:id/retire` | A | | `{ resource }` |
| POST | `/resources/:id/restore` | A | | `{ resource }` |

Resource body: `{ code, name, type, status, lat, lng, homeBase, capacity, currentLoad, capabilities[] }`.
`type`: ambulance | supply_truck | personnel | shelter.
`status`: available | en_route | on_scene | out_of_service.
`capabilities`: advanced_life_support, trauma_kit, water_rescue, fire_fighting, search_and_rescue,
heavy_equipment, electrical_repair, food_and_water, medical_supplies.

Rules: codes are unique, `currentLoad ≤ capacity`, and the status of a unit on an active incident cannot be
changed (resolve the incident first).

## Users (admin)

| Method | Path | Roles | Body | Returns |
|---|---|---|---|---|
| GET | `/users` | A | | `{ users }` |
| POST | `/users` | A | `{ name, email, role, password (8+), resourceId? }` | `201 { user }` |
| PUT | `/users/:id` | A | `{ name, role, resourceId? }` | `{ user }` |
| POST | `/users/:id/password` | A | `{ password }` | `{ user }` |
| POST | `/users/:id/deactivate` | A | | `{ user }` (not yourself) |
| POST | `/users/:id/activate` | A | | `{ user }` |

`resourceId` is only kept for responders and cannot be a shelter.

## Feeds: demo feed, flood scenario, crawler

| Method | Path | Roles | Returns |
|---|---|---|---|
| GET | `/feeds/social` | C, A | `{ status: { running, posted, total, intervalSeconds } }` (demo feed) |
| POST | `/feeds/social/start` · `/stop` · `/rewind` | C, A | `{ status }` |
| POST | `/feeds/scenario/flood` | C, A | `{ queued }` sample reports put in the queue at once |
| GET | `/feeds/crawler` | C, A | `{ status: { running, maxAgeMinutes, sources[] } }` |
| POST | `/feeds/crawler/start` · `/stop` | C, A | `{ status }` (social media monitoring on / off) |

Each source: `key ("mastodon" | "bluesky" | "telegram" | "weather"), label, state ("off" | "running" |
"error" | "not_configured"), detail, setupHint, lastCheckAt, lastError, postsQueued, postsTooOld`.

## Decision log and analytics

| Method | Path | Roles | Returns |
|---|---|---|---|
| GET | `/audit?actorType=&area=&search=&beforeId=&limit=` | C, A | `{ entries }` newest first (`limit` 1–200, default 50; `area` = first part of the action, e.g. `dispatch`) |
| GET | `/analytics?days=` | C, A | after-action figures (`days` 1–365; omit for everything): `period, summary, byType, decisions, overrideReasons, classification, reviews, units, recentResolved, batches, sources` |

## Geocoding (proxy to OpenStreetMap Nominatim)

| Method | Path | Roles | Returns |
|---|---|---|---|
| GET | `/geocode/search?q=` | any | `{ results: [{ label, lat, lng }] }` (max 5, Chennai preferred) |
| GET | `/geocode/reverse?lat=&lng=` | any | `{ label }` |

Requests are spaced at least 1.1 s apart and cached, following Nominatim's usage policy.

---

## WebSocket events (Socket.IO, same port)

Connect with `io({ auth: { token } })`. See [ARCHITECTURE.md §7](ARCHITECTURE.md#7-real-time-events).

| Event | Sent to | Payload |
|---|---|---|
| `incident:updated` | control room | Incident |
| `resource:updated` | control room | Resource |
| `decision:updated` | control room | Dispatch decision |
| `report:updated` | control room | `{ report, incident?, merged? }` |
| `batch:status` | control room | Batch status |
| `crawler:status` | control room | Crawler status |
| `feed:status` | control room | Demo feed status |
| `unit:moved` | control room + the unit's responder | `{ resourceId, incidentId, lat, lng, remainingMeters, remainingSeconds }` |
| `notification` | control room or one user | `{ id, level ("urgent" \| "warning" \| "info"), title, message, incidentId?, createdAt }` |
| `task:assigned` | the unit's responder | `{ incident, resource }` |
| `task:updated` | the unit's responder | `{ resourceId }` (next stop, new route, task finished) |

---

## Try it with curl

```bash
# log in
curl -X POST http://localhost:4000/api/auth/login -H "Content-Type: application/json" \
  -d "{\"email\":\"commander@drrc.local\",\"password\":\"Commander@123\"}"

# use the token from the answer
curl http://localhost:4000/api/incidents -H "Authorization: Bearer <token>"
```
