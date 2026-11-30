# The Project, Explained From Zero

**Disaster Response Resource Coordinator**: a complete explanation for our team.

This document assumes you know **nothing** about the problem, the technologies, or the code. Read it from top
to bottom once; after that, use it as a reference. Every number, file name and rule mentioned here is taken
from the actual code.

| Part | What you will learn |
|---|---|
| [1. The problem](#part-1-the-problem) | Why this project exists |
| [2. Our solution](#part-2-our-solution) | What the platform does, in plain words |
| [3. One report's journey](#part-3-one-reports-journey-the-whole-system-as-a-story) | The whole system told as a story |
| [4. The big picture](#part-4-the-big-picture-architecture) | The main building blocks and how they talk |
| [5. The tech stack](#part-5-the-tech-stack-what-why-how) | Every technology: what it is, why we chose it, how we use it |
| [6. Core concepts](#part-6-core-concepts-you-must-understand) | The ideas you must be able to explain |
| [7. The database](#part-7-the-database-table-by-table) | Every table and column |
| [8. The AI agents and algorithms](#part-8-the-agents-and-algorithms-in-detail) | Exactly how decisions are made, with worked examples |
| [9. Backend files](#part-9-backend-file-by-file) | Every server file: job, input, output, connections |
| [10. Frontend files](#part-10-frontend-file-by-file) | Every screen file: job, input, output, connections |
| [11. How the files connect](#part-11-how-the-files-connect-call-chains) | Step-by-step call chains for every action |
| [12. Real-time updates](#part-12-real-time-updates) | How screens update by themselves |
| [13. Security](#part-13-security) | How the system is protected |
| [14. Configuration and commands](#part-14-configuration-and-commands) | The settings file and every command |
| [15. Requirements coverage](#part-15-requirements-coverage-srs--what-we-built) | SRS requirement → what we built |
| [16. Testing, limitations, future](#part-16-testing-limitations-and-future-work) | What was checked, what is missing, what is next |
| [17. Viva question bank](#part-17-viva-question-bank) | 80+ examiner questions with answers |
| [18. Glossary](#part-18-glossary) | Every technical word in one line |
| [19. End-term features](#part-19-end-term-features-in-depth) | Crawler, batches, Supervisor, simulation, re-routing, trips, alerts, analytics, tests, production |

Related documents: [USER_GUIDE.md](USER_GUIDE.md) (how to use the screens), [ARCHITECTURE.md](ARCHITECTURE.md)
(short technical summary), [API.md](API.md) (all endpoints), [IMPROVEMENT_SCOPE.md](IMPROVEMENT_SCOPE.md),
[../TODO.md](../TODO.md) (task list).

---

# Part 1: The problem

## 1.1 What happens in a disaster control room

When a disaster strikes a city, such as the Chennai floods of 2015 or the flooding after Cyclone Michaung in
December 2023, the city's emergency control room is suddenly flooded with information:

- Hundreds of **phone calls** ("water has entered our house, my mother is trapped").
- Thousands of **social media posts** ("Velachery main road is under water #ChennaiRains").
- **Weather alerts** about heavy rain or strong winds.

At the same time, the control room has a limited number of **resources** (things it can send):
ambulances, fire and rescue teams, boat teams, road clearing crews, electricity crews, supply trucks, and
relief camps (shelters) where people can stay.

The job of the control room staff, called **coordinators** or **commanders**, is to decide, again and
again: *"Which problem is the most urgent, and which unit should go there?"*

## 1.2 Why this is hard (the six pain points)

| # | Pain point | Example |
|---|---|---|
| 1 | **Too much information** | 500 messages arrive in an hour; nobody can read them all carefully. |
| 2 | **Duplicates** | 20 people report the same flooded street. It looks like 20 problems but is really one. |
| 3 | **Unclear priority** | A trapped elderly couple and a fallen tree arrive at the same time. Which first? |
| 4 | **Wrong unit sent** | The nearest unit on the map is across a river and takes 30 minutes by road; or it is an ambulance when a boat is needed. |
| 5 | **No shared picture** | Different staff see different lists; two people send units to the same place, or the same unit is sent twice. |
| 6 | **No record** | After the disaster, nobody can say who decided what, when, and why. |

## 1.3 Who the users are

The SRS (our requirements document) is clear: the platform is **not for the general public**. It is for:

| Role | Who | What they need |
|---|---|---|
| **Commander / Coordinator** | Control-room staff | One live, sorted list of incidents; good suggestions; full map |
| **Field Responder** | Crew of an ambulance, rescue team or truck | Know what they have been assigned |
| **Admin** | Person managing vehicles, teams and shelters | Keep the list of resources correct |
| **Report Intake (system)** | Not a person: the background service that receives reports | Collect reports from all channels |

---

# Part 2: Our solution

## 2.1 In one paragraph

Our platform collects reports from several channels, uses **AI agents** to understand each report (what
happened, how serious, how sure the AI is), **merges** reports about the same event into one **incident**,
**ranks** incidents by an explainable **priority score**, and **recommends** which unit to send based on real
**road travel time** and the right **equipment**, with a reason written in plain English. A **human
commander approves or changes every decision**, and **every decision is recorded**. All screens update
**live**.

## 2.2 How each pain point is solved

| Pain point | Our feature | Where in the code |
|---|---|---|
| Too much information | **Triage Agent** reads and classifies every report automatically | `server/src/agents/triage/` |
| Duplicates | **Deduplication**: same type, within 500 m and 60 minutes → merged | `reports.service.ts` |
| Unclear priority | **Priority (urgency) score 0–100** with an explanation | `agents/triage/urgency.ts` |
| Wrong unit | **Dispatch Agent** + **Routing Agent**: right equipment, real road ETA | `agents/dispatch/`, `agents/routing/` |
| No shared picture | **Live dashboard** for everyone, safe against double-booking | `realtime/socket.ts`, `dispatch.service.ts` |
| No record | **Audit log** of every agent decision and human action | `modules/audit/audit.service.ts` |

## 2.3 Three principles we followed (the SRS calls these non-functional requirements)

1. **Human in the loop.** The AI only *suggests*. Nothing is dispatched until a commander clicks.
2. **Explainability.** Every score and every suggestion comes with a human-readable reason, not just a number.
3. **Auditability.** Every agent decision and every human response is stored with a timestamp.

## 2.4 What was built for the mid-term and what was added for the end-term

For the **mid-term** we built the complete core loop:
*report → triage → merge → queue → recommend → approve/override → track → resolve*, plus login, admin, live
map and audit.

For the **end-term** we added everything else in the SRS, plus two features the team asked for:

| Added for the end-term | In one line |
|---|---|
| **Social media crawler** | Reads real posts from Mastodon (hashtags), Bluesky (search) and a Telegram bot, and weather alerts from Open-Meteo |
| **Batch processing** | Reports are no longer handled one by one: they are collected for 60 seconds and the whole batch is processed together, with **one AI call per batch** |
| **"Needs a location" list** | Posts without a place are not lost: a commander pins them on the map |
| **Supervisor Agent** | One LangGraph graph that runs Triage → Dispatch → Routing, prepares a unit suggestion for every waiting incident, never offers one unit to two incidents, and flags what needs the commander |
| **Vehicle simulation** | Sent units drive along their road route on the map; a person confirms arrival |
| **Live re-routing** | When a road is reported blocked, moving units get a route around it if OSRM offers one, otherwise the commander is alerted; a commander can also redirect a moving unit |
| **Multi-stop truck trips** | One supply truck can serve several food / water shortages in one trip, in the best order |
| **Responder phone view** | The crew sees their task, the route, the reports and photos, and presses "Arrived" / "Resolved" |
| **Alerts** | Live in-app alerts for severe incidents, decisions needed, arrivals and route problems |
| **Urgency aging and re-prioritisation** | Waiting incidents slowly gain points; a commander can move an incident up or down with a reason |
| **Merge and split** | A commander joins two incidents or moves reports into a new one |
| **Photos** | Attached on the form or sent to the Telegram bot |
| **Decision log, analytics, user accounts** | Pages for the audit trail, after-action figures, and managing logins |
| **Tests and production mode** | 38 automated tests; one command serves the whole app |

The full list is in Part 15 and in [TODO.md](../TODO.md). Part 19 explains every end-term feature in depth.

---

# Part 3: One report's journey (the whole system as a story)

Follow one report from start to finish. Every step names the file that does the work.

**10:02, posts arrive.**
The commander has turned on **Social media monitoring** and clicked **Start** on the demo feed. The crawler
(`modules/feeds/crawler.ts` with `sources/mastodon.ts`, `bluesky.ts`, `telegram.ts`, `weather.ts`) and the demo
feed (`modules/feeds/socialFeed.ts`) do only one thing: they **put each post in the report queue**
(`queueReport()` in `modules/reports/reports.service.ts`, status *queued*). Nothing is classified yet. One of
them comes from `@velachery_resident22`: *"Water entered our street in Velachery, almost waist deep now.
Elderly couple ... trapped, please send help"*.

**10:03:00, the batch runs.** Every 60 seconds the batch clock (`modules/batches/batchScheduler.ts`) starts the
**Supervisor Agent** (`agents/supervisor/supervisorGraph.ts`). Its first step is the batch processor
(`processBatch()` in `modules/batches/batch.service.ts`), which takes **every** queued report at once, say 12
of them:

1. **Reposts**: the same text twice in this batch is used once.
2. **Understand (Triage Agent)**: `runBatchTriage()` in `agents/triage/triageGraph.ts` sends **all 12 reports
   to Google Gemini in one call** (`llmClassifier.ts`). For each one Gemini returns: is it a real emergency?
   type, severity, confidence, a short title, a reason, and the place named in the text. For our post:
   *relevant, flood, severity 5, 95% sure, place "Velachery"*. If there is no key or Gemini fails, **keyword
   rules** (`ruleClassifier.ts`) do the same job, less well, and everything they classify is marked
   **Needs checking**. A joke like "Chennai rains are something else today!" is marked *not relevant* and
   skipped, with the reason recorded.
3. **Where is it?** The demo post already has coordinates. A real post usually does not, so the place name is
   looked up (`agents/triage/locator.ts`: Nominatim inside Chennai, or our list of Chennai localities). If no
   place is found, the report goes to the **Needs a location** list for a commander.
4. **Group and deduplicate**: reports of the same type within 500 m are one event. PostgreSQL/PostGIS is asked:
   *"Is there an active flood incident within 500 m that got a report in the last 60 minutes?"* No, so a **new
   incident #1** is created. Its **priority score** (`urgency.ts`): severity 5 × 15 = 75, plus 10 for flood,
   plus 0 for extra reports = **85**.
5. **Record and tell everyone**: each classification and the batch summary go into `audit_log`, and the new
   incident is pushed through the WebSocket (`realtime/socket.ts` → `broadcast('incident:updated', ...)`).
   Every commander screen shows it at once, sorted by score, as a dark red circle on the map. Because it is
   *critical*, an **alert** appears at the top of every commander's screen.

**10:03:02, the Supervisor prepares a unit.** Still in the same graph, the Supervisor looks at every incident
waiting for a unit, most urgent first, and asks the **Dispatch Agent** (`agents/dispatch/dispatchAgent.ts`) for
a suggestion:
1. a flood needs a **response team with a water rescue boat** (`requirements.ts`);
2. PostGIS finds the **8 nearest available** teams (using the spatial index);
3. teams with a boat go first and the best **4** are kept;
4. the **Routing Agent** (`agents/routing/routingAgent.ts`) asks the **OSRM** server for real driving times;
5. they are scored (travel minutes + penalties) and a reason is written:
   *"BOAT-02 recommended: 9 min by road (6.5 km), about the same time as BOAT-03. Carries water rescue boat."*

A unit suggested for a more urgent incident is never offered to a less urgent one (**conflict resolution**).
The suggestion is saved as a **pending** decision in `dispatch_decisions`, and because lives are at risk the
Supervisor marks it **Needs your decision** (its **escalation policy**).

**10:04, the commander acts.** Priya (commander) clicks incident #1. The right panel
(`client/src/components/IncidentPanel.tsx`) shows the score and its explanation, the classification and its
reason, and the prepared suggestion with the road route on the map.

**10:04:30, the human decides.** Priya clicks **Send BOAT-02** (`POST /api/dispatch/decisions/1/accept`).
`decide()` in `modules/dispatch/dispatch.service.ts` does everything in **one database transaction** with row
locks: the decision is *accepted*, BOAT-02 becomes *en route* and is linked to incident #1, the incident
becomes *dispatched*. It writes the audit log, pushes the changes to all screens, and sends the task to the
responder who crews BOAT-02.

**10:04:31, the unit moves.** The vehicle simulation (`modules/simulation/vehicleSim.ts`) drives BOAT-02
along its OSRM road route on everyone's map (10 times faster than real time, so a demo is watchable). The
crew's phone (`client/src/pages/ResponderPage.tsx`) shows the incident, what people reported, the route and
"About 9 min away". If someone reports a blocked road on that route, the unit is re-routed around it if
possible.

**10:06, arrival.** BOAT-02 reaches the spot; the control room gets an alert. The crew presses **Arrived** on
the phone (or Priya clicks **Mark as arrived**): incident and unit become *on scene*.

**10:40, done.** The crew presses **Resolved**. The incident leaves the active list and BOAT-02 is *available*
again. The incident's **History** shows the whole story with times: agent decisions (blue dots) and human
actions (green dots). Later, the **Analytics** page uses these times to show how fast incidents were handled.

That is the whole system. The rest of this document explains each piece in depth.

---

# Part 4: The big picture (architecture)

## 4.1 The four building blocks

```
 ┌──────────────────────────────┐        ┌────────────────────────────────────────┐
 │  FRONTEND (the "client")     │  REST  │  BACKEND (the "server")                │
 │  React app in the browser    │◀──────▶│  Node.js + Express                      │
 │  - Login                     │  JSON  │  - REST API (routes + services)         │
 │  - Dashboard (list+map+panel)│        │  - Agents: Supervisor, Triage,          │
 │  - Log a report              │◀───────│    Dispatch, Routing                    │
 │  - Decision log, Analytics   │  Web-  │  - Batch clock, crawler, demo feed      │
 │  - Resources, Users (admin)  │  Socket│  - Vehicle simulation                   │
 │  - My unit (responder phone) │        │  - Socket.IO (live push, alerts)        │
 └──────────────────────────────┘        └──────┬──────────────┬────────────────────┘
                                                │ SQL          │ HTTPS
                                                ▼              ▼
                                  ┌──────────────────┐   ┌───────────────────────────────┐
                                  │ PostgreSQL       │   │ External services             │
                                  │ + PostGIS        │   │ - Google Gemini (AI)          │
                                  │ (all data)       │   │ - OSRM (road routes, ETAs)    │
                                  └──────────────────┘   │ - Nominatim (address lookup)  │
                                                         │ - OpenStreetMap tiles (map)   │
                                                         │ - Mastodon, Bluesky, Telegram │
                                                         │ - Open-Meteo (weather)        │
                                                         └───────────────────────────────┘
```

- **Frontend:** what you see. It runs inside the browser and never touches the database directly.
- **Backend:** the brain. It checks who you are, applies the rules, runs the agents, and stores data.
- **Database:** the memory. It stores users, resources, reports, incidents, decisions and the audit log.
- **External services:** free online services we call for AI, road routes, addresses, map images, social
  media posts and weather.

## 4.2 How the frontend and backend talk (two channels)

The SRS (§3) asks for both of these:

| Channel | Direction | Used for | Example |
|---|---|---|---|
| **REST over HTTP** | browser asks → server answers | Loading data, performing actions | `POST /api/dispatch/decisions/5/accept` |
| **WebSocket (Socket.IO)** | server pushes → browser, any time | Live updates to all screens | event `incident:updated` with the new incident |

**Why both?** REST is simple and reliable for "do this, tell me the result". But only a WebSocket lets the
server tell *other* people's screens that something changed, without them refreshing.

## 4.3 Layers inside the backend

```
HTTP request
   ▼
app.ts ─ middleware: helmet (security headers) → cors → JSON parser → morgan (logging)
   ▼
requireAuth (is there a valid login token?)
   ▼
<feature>.routes.ts   ← checks the ROLE, VALIDATES the input (zod), calls the service
   ▼
<feature>.service.ts  ← BUSINESS RULES + SQL; writes the AUDIT LOG; BROADCASTS live updates
   │      └──▶ agents/ (Triage, Dispatch, Routing) when intelligence is needed
   ▼
db/pool.ts → PostgreSQL + PostGIS
```

Every feature (auth, reports, incidents, resources, dispatch, feeds, geocode, audit) follows this same
pattern, in its own folder under `server/src/modules/`. Once you understand one, you understand all.

## 4.4 Monorepo layout

"Monorepo" means one project folder containing both the frontend and the backend:

```
disaster-response-coordinator/
├── package.json        root scripts: setup, dev, build, start, test, db:*
├── server/             the backend (its own package.json and libraries; tests in server/test)
├── client/             the frontend (its own package.json and libraries)
└── docs/               documentation
```

---

# Part 5: The tech stack (what, why, how)

The SRS gave choices ("FastAPI **or** Node/Express", "LangGraph **or** CrewAI", "Leaflet **or** Mapbox",
"self-hosted OSRM **or** a maps API"). The team made each choice; the reasons are below.

## 5.1 Summary table

| Layer | Technology | One-line reason |
|---|---|---|
| Language | **TypeScript** (JavaScript with types) | One language for frontend and backend; types catch mistakes early |
| Runtime | **Node.js 24** | Runs JavaScript/TypeScript on the server |
| Backend framework | **Express 5** | The most widely used, simplest Node web framework |
| Frontend library | **React 19** | Industry standard for interactive screens |
| Frontend build tool | **Vite 8** | Very fast development server and production build |
| Routing (pages) | **React Router 7** | Maps URLs like `/resources` to screens |
| Maps | **Leaflet 1.9** + **react-leaflet 5** + **OpenStreetMap** tiles | Free, no API key, open data |
| Database | **PostgreSQL 17** | Reliable relational database, required by the SRS |
| Geospatial | **PostGIS 3.6** | Distance and "nearest" queries with spatial indexes, required by the SRS |
| DB driver | **pg** (node-postgres) | Lets Node send SQL to PostgreSQL |
| Real-time | **Socket.IO 4** (WebSockets) | Live updates with rooms and auto-reconnect |
| Agent framework | **LangGraph.js 1.x** | Builds AI workflows as explicit graphs |
| AI model | **Google Gemini** (`gemini-3.5-flash-lite`) via **@langchain/google-genai** | Fast, has a free tier, structured output |
| Routing engine | **OSRM** (public server) | Real road routes and travel times on OpenStreetMap data |
| Geocoding | **Nominatim** (OpenStreetMap) | Free address ↔ coordinates lookup |
| Social media sources | **Mastodon** API, **Bluesky** (AT Protocol) API, **Telegram Bot API** | Real posts for the crawler (end-term) |
| Weather feed | **Open-Meteo** | Free hourly rain and wind data, no key (end-term) |
| Photo uploads | **multer** | Standard Express library for file uploads (end-term) |
| Tests | **node:test** (built into Node) | No test library to install (end-term) |
| Validation | **zod 4** | Checks all input and the settings file |
| Auth | **JWT** (jsonwebtoken) + **bcryptjs** | Stateless login tokens; safe password storage |
| Security | **helmet**, **cors** | Security headers; only our app may call the API |
| Logging | **morgan** + small custom logger | One line per request; timestamped messages |
| Settings | **dotenv** | Reads the `.env` settings file |
| TS runner | **tsx** | Runs TypeScript directly on the server (no build step) |
| Dev helper | **concurrently** | Starts server and client together |
| Lint | **oxlint** | Finds common mistakes in frontend code |
| Package manager | **npm** | Installs all the libraries |

## 5.2 Each technology explained

### TypeScript
- **What:** JavaScript plus *types*. You declare that `severity` is a number and `status` is one of
  `'open' | 'dispatched' | 'on_scene' | 'resolved'`. The editor then underlines mistakes before you run the code.
- **Why:** Both halves of the project use the same language. With a team new to the stack, catching typos
  and wrong data shapes early saves hours.
- **How:** `server/tsconfig.json` and `client/tsconfig.*.json` configure it. `npm run typecheck` checks the
  whole project. Data shapes are declared in `server/src/domain.ts`, the `*.service.ts` files, and
  `client/src/api/types.ts`.

### Node.js
- **What:** a program that runs JavaScript outside the browser, used for servers.
- **Why:** It is the runtime for Express, and it is very good at handling many simultaneous connections
  (WebSockets), which a live dashboard needs.
- **How:** `server/src/index.ts` is the starting point. **tsx** runs our TypeScript directly (`npm run dev`
  uses `tsx watch`, which restarts the server when a file is saved).

### Express 5
- **What:** a small library that maps a URL and method (e.g. `POST /api/reports`) to a function.
- **Why not FastAPI (Python)?** The team chose one language (TypeScript) for the whole project. LangGraph has
  an official JavaScript version, so the agents can live in the same server.
- **How:** `server/src/app.ts` creates the app, adds middleware and mounts each feature's router.
  Express 5 automatically forwards errors from `async` functions to our error handler, so routes need no
  try/catch.

### React 19
- **What:** a library for building screens out of **components** (functions that return what to show).
  When data (**state**) changes, React redraws only what changed.
- **Why:** The dashboard has many parts updating at once (list, map, panel). React handles this cleanly,
  and it is the most widely used frontend library.
- **How:** Every file in `client/src/pages/` and `client/src/components/` is a component. We use only React's
  built-in tools (`useState`, `useEffect`, `useContext`); no extra state library is needed.

### Vite
- **What:** the tool that serves the React app during development (port **5173**) and builds optimised
  files for production.
- **Why:** It starts instantly and updates the browser the moment you save a file. It is the official
  recommendation for new React projects.
- **How:** `client/vite.config.ts`. It also has a **proxy**: any browser request to `/api` or `/socket.io`
  is forwarded to the backend on port **4000**, so the browser only ever talks to one address.

### React Router
- **What:** decides which page to show for which URL.
- **How:** `client/src/App.tsx` lists the pages: `/login`, `/` (dashboard), `/reports/new`, `/resources`,
  `/responder`. Each protected page is wrapped in `RequireRole` (`client/src/auth/RequireRole.tsx`).

### Leaflet, react-leaflet and OpenStreetMap
- **What:** Leaflet draws interactive maps. react-leaflet lets us use it as React components.
  OpenStreetMap (OSM) is a free, community-made world map; its "tiles" are the map pictures.
- **Why not Mapbox?** Mapbox needs an account and a token. Leaflet + OSM is completely free, with no key.
- **How:** `client/src/components/MapView.tsx` (dashboard map) and `LocationPicker.tsx` (small "click to
  choose a place" map). Incidents are `CircleMarker`s, units are `Marker`s with a custom square icon
  (`client/src/lib/mapStyle.ts`), and the route is a `Polyline`.

### PostgreSQL
- **What:** a relational database: data in **tables** (rows and columns), connected by **foreign keys**,
  queried with **SQL**.
- **Why:** Required by the SRS. Our data is strongly connected (reports belong to incidents, decisions
  link incidents to resources), which is exactly what relational databases are good at. It supports
  **transactions**, which we need to avoid double-booking a unit.
- **How:** schema in `server/src/db/migrations/001_init.sql`, connection in `server/src/db/pool.ts`. We
  write **plain SQL** (no ORM) so every query is visible and explainable.

### PostGIS
- **What:** an extension that adds geography to PostgreSQL: point types, distance functions and spatial
  indexes.
- **Why:** The SRS requires "proper geospatial indexing (not naive distance loops)". PostGIS answers "which
  units are nearest?" and "is anything within 500 m?" using an index, without checking every row.
- **How:** location columns of type `GEOGRAPHY(POINT, 4326)`, **GIST** indexes on them, and the functions
  `ST_MakePoint`, `ST_DWithin`, `ST_Distance` and the operator `<->`. Details in Part 6.6.

### pg (node-postgres)
- **What:** the library Node uses to send SQL to PostgreSQL.
- **How:** `db/pool.ts` creates a **connection pool** (a set of reusable database connections) and two
  helpers: `query()` for a single statement, and `withTransaction()` for all-or-nothing groups. It also tells
  `pg` to return `NUMERIC` columns (scores, confidence) as normal numbers.

### Socket.IO
- **What:** a library built on WebSockets: a permanent two-way connection between browser and server. It adds
  **rooms** (send to a group), automatic reconnection, and authentication on connect.
- **Why:** The SRS asks for updates "within ~1–2 seconds" on all connected screens.
- **How:** server side `server/src/realtime/socket.ts`; browser side `client/src/hooks/SocketContext.tsx`
  and `useLiveData.ts`. Details in Part 12.

### LangGraph.js
- **What:** a library for building AI workflows as a **graph**: a shared **state** object, **nodes** (steps
  that are functions) and **edges** (which step comes next), including **conditional edges** (choose the next
  step at run time).
- **Why not CrewAI?** LangGraph makes the control flow explicit and drawable, which is easy to explain in a
  viva. It handles "if the AI fails, use rules" cleanly, and it scales to the end-term Supervisor Agent,
  which coordinates several agents.
- **How:** `server/src/agents/triage/triageGraph.ts`: three nodes (`classify_with_ai`, `classify_with_rules`,
  `check_confidence`) and one conditional edge.

### Google Gemini and @langchain/google-genai
- **What:** Gemini is Google's large language model (LLM). The LangChain package is a standard wrapper that
  lets LangGraph talk to it.
- **Why:** A good free tier for students, and support for **structured output** (the reply is forced into
  our exact data shape).
- **How:** `server/src/agents/triage/llmClassifier.ts`. Settings: model `gemini-3.5-flash-lite` (changeable in
  `.env`), **temperature 0** (same input gives the same answer), **90-second timeout** for a whole batch,
  **1 retry**, and **one call per batch** of up to 40 reports. `npm run ai:check` tests the key.

### OSRM (Open Source Routing Machine)
- **What:** an open-source engine that computes real driving routes and times on OpenStreetMap roads.
- **Why:** The SRS says the Dispatch Agent must use real ETAs "rather than assuming nearest = best".
  The public OSRM server is free and needs no key. A self-hosted OSRM can replace it by changing one
  setting (`OSRM_URL`).
- **How:** `server/src/agents/routing/routingAgent.ts` uses two OSRM services:
  - **table:** travel times from several units to one incident, in one request
  - **route:** the full path, to draw on the map

  Every request has an 8-second timeout. If OSRM fails, a clearly labelled estimate is used instead.

### Nominatim
- **What:** OpenStreetMap's free geocoder: address → coordinates ("search") and coordinates → address
  ("reverse").
- **How:** `server/src/modules/geocode/geocode.routes.ts`. The browser asks our server, which asks Nominatim.
  Nominatim's rules allow at most 1 request per second and require an identifying "User-Agent", so our
  server queues requests 1.1 s apart, caches answers, and prefers results inside a box around Chennai.

### zod
- **What:** a library to describe what valid data looks like and check it.
- **How:** in every route file (e.g. a report text must be 10–2000 characters, latitude between −90 and 90),
  in `middleware/validate.ts` (turns a failure into a clear 400 error), in `config/env.ts` (the settings
  file), and in `llmClassifier.ts` (the shape the AI must answer in).

### JWT and bcrypt
- **bcrypt (bcryptjs):** turns a password into a **hash**, a one-way scramble. We store only the hash. At
  login, bcrypt checks whether the typed password matches the hash.
- **JWT (JSON Web Token):** after login, the server gives the browser a **signed token** containing
  `{ id, name, role, resourceId }` that expires after **12 hours**. The browser sends it with every request
  as `Authorization: Bearer <token>`. The server checks the signature with a secret only it knows
  (`JWT_SECRET`), so a modified token is rejected.
- **How:** `server/src/middleware/auth.ts` (sign, verify, `requireAuth`, `requireRole`) and
  `modules/auth/auth.routes.ts` (login). In the browser: `client/src/auth/AuthContext.tsx`, with the token
  kept in `localStorage`.

### Smaller helpers
- **helmet:** adds standard security headers to every response.
- **cors:** allows only our web app's address (`CLIENT_ORIGIN`) to call the API from a browser.
- **morgan:** prints one line per request in the server window, e.g. `POST /api/reports 201 412 ms`.
- **dotenv:** loads `server/.env` into the program's settings.
- **concurrently:** `npm run dev` in the root starts the server and the client in one window, labelled
  `[server]` and `[client]`.
- **oxlint:** a fast checker for common mistakes in the frontend (`npm run lint` inside `client`).
- **multer** (end-term): reads photo uploads (multipart forms) and saves them in `server/uploads`.
- **node:test** (end-term): Node's built-in test runner, run through tsx (`node --import tsx --test`); no test library to install.

### Social platforms and weather (end-term)
- **Mastodon:** an open, decentralised social network. Public hashtag timelines can be read without an account.
- **Bluesky:** a social network built on the AT Protocol. Its post search needs a logged-in account, so we use an **app password**.
- **Telegram Bot API:** people message the control room's bot; we read messages with long polling.
- **Open-Meteo:** a free weather forecast API (no key for non-commercial use); we read hourly rain and wind gusts.

---

# Part 6: Core concepts you must understand

## 6.1 Client–server
The **client** (browser) shows things and collects clicks. The **server** decides and remembers. Rule: **never
trust the client**. Even if a button is hidden for admins, the server still checks the role
(`requireRole`), because anyone can send requests without our screens.

## 6.2 REST API and HTTP status codes
A REST API is a set of URLs, each one action on a "resource" (thing):

| Method | Meaning | Our example |
|---|---|---|
| GET | read | `GET /api/incidents` |
| POST | create / do an action | `POST /api/reports`, `POST /api/dispatch/decisions/5/accept` |
| PUT | replace / update | `PUT /api/resources/3` |

Status codes we return: **200** OK, **201** created, **400** bad input, **401** not logged in or session
expired, **403** logged in but not allowed, **404** not found, **409** conflict (e.g. unit no longer
available), **500** unexpected server error. Errors are always `{ "error": "readable message" }`.

## 6.3 Middleware
Functions that run before the route, like checkpoints at a gate. Order in our app: security headers → CORS
→ read JSON body → log the request → (for `/api/*`, except health and login) check the login token → check
the role → the route itself → (if anything fails) the error handler.

## 6.4 Authentication vs authorisation
- **Authentication** = *who are you?* (login, JWT): `requireAuth`.
- **Authorisation** = *what may you do?* (role check): `requireRole('commander')`.

## 6.5 Database ideas
- **Table / row / column:** like a spreadsheet with strict rules.
- **Primary key:** unique id of a row (`id SERIAL`, which counts up automatically).
- **Foreign key:** a column pointing to another table's row (`reports.incident_id → incidents.id`).
- **CHECK constraint:** a rule the database enforces itself, e.g. `severity BETWEEN 1 AND 5`, or status must
  be one of four values. Even buggy code cannot store invalid data.
- **Index:** a lookup structure that makes searching fast, like the index at the back of a book.
- **Transaction:** a group of changes that either all happen or none do (BEGIN … COMMIT / ROLLBACK). This is
  the "A" (atomicity) in ACID.
- **Row lock (`SELECT … FOR UPDATE`):** while one request is changing a row, another request that wants the
  same row waits. This prevents race conditions.
- **Race condition:** a bug where the result depends on which of two simultaneous actions finishes first.
  For example, two commanders send the same unit at the same instant.
- **Migration:** a versioned SQL file that changes the database structure. A runner applies each file once.
- **Seed:** sample data loaded for demos.
- **JSONB:** a column that stores flexible JSON. We use it for the list of candidate units the agent
  compared, because its shape is nested and varies in length.

## 6.6 Geospatial ideas (PostGIS)
- **Coordinates:** latitude (north–south, Chennai ≈ 13.0) and longitude (east–west, Chennai ≈ 80.2).
- **SRID 4326:** the code for the standard GPS coordinate system (WGS 84), the same one phones use.
- **`GEOGRAPHY` vs `GEOMETRY`:** *geometry* treats the earth as flat (distances in degrees);
  *geography* treats it as round and returns distances in **metres**. We use geography, so "500" means
  500 metres.
- **`ST_MakePoint(lng, lat)`:** builds a point. **Longitude comes first**, a common mistake to avoid.
- **`ST_DWithin(a, b, 500)`:** true if a and b are within 500 m. Uses the index. Used for deduplication.
- **`ST_Distance(a, b)`:** exact distance in metres. Used to show "85 m away" and for ranking.
- **`a <-> b` in `ORDER BY`:** the **KNN** ("k-nearest neighbours") distance operator. With a GIST index,
  PostgreSQL walks the index outward from the point and stops once it has enough rows. Used to find the
  nearest units.
- **GIST index:** "Generalised Search Tree", a tree that groups nearby points into boxes. A search only
  opens boxes near the target instead of checking every row. This is what the SRS calls "proper geospatial
  indexing".

## 6.7 AI ideas
- **LLM (large language model):** an AI trained on huge amounts of text that can read and write language.
- **Prompt:** the instructions we give the LLM. Ours (`SYSTEM_PROMPT` in `llmClassifier.ts`) describes the
  eight incident types, the five severity levels, and rules such as "base your answer only on the text" and
  "be honest about confidence".
- **Structured output:** we give the model a schema (type, severity, confidence, title, reason) and it must
  reply in exactly that shape, which zod then validates. No fragile parsing of free text.
- **Temperature:** randomness. 0 means the most predictable answer, which is right for classification.
- **Hallucination:** when an AI states something false with confidence. Our protections: the answer is
  limited to fixed options, it must give a confidence, low confidence goes to a human, and the AI never
  dispatches anything.
- **Agent:** in our project, a component with a goal that uses tools (an LLM, database queries, routing) to
  reach a decision and explains it. Triage, Dispatch and Routing are our three agents.
- **Human in the loop:** a person approves every critical action.

## 6.8 Frontend ideas
- **Component:** a function that returns what to show (`IncidentList`, `MapView`).
- **Props:** inputs passed from a parent component to a child.
- **State (`useState`):** data that, when changed, redraws the component.
- **Effect (`useEffect`):** code that runs after drawing, e.g. load data or listen to the socket.
- **Context:** data shared by many components without passing it through every level (the logged-in user,
  the socket connection).
- **Custom hook:** our own reusable function starting with `use` (`useLiveData`, `useNow`, `useSocket`).
- **`key`:** when the key changes, React throws away and recreates the component. We use
  `<IncidentPanel key={selectedId}>` so opening a different incident starts fresh.

---

# Part 7: The database, table by table

Files: `server/src/db/migrations/001_init.sql` (mid-term), `002_batches_and_crawler.sql` and
`003_end_term.sql` (end-term). Nine tables plus one bookkeeping table: the six below, and three added for the
end-term: **`report_batches`** (one row per batch: counts, method, AI calls, summary), **`crawler_state`**
(each crawler source's cursor) and **`unit_stops`** (the stops of a supply truck's trip, in order).
End-term columns: reports got `platform`, `external_id` (unique per platform), `url`, `processing_status`,
`skip_reason`, `triage` (JSON), `batch_id` and an optional location; incidents got `urgency_aging`,
`urgency_adjustment` (+ reason) and `merged_into_id`; dispatch decisions got `requested_by` and
`escalation`; users got `active`.

## 7.1 Relationships

```
                    resource_id (the unit a responder crews)
     users ─────────────────────────────────────────┐
       │ decided_by / created_by                      ▼
       │                                         resources ◀─────────────┐
       │                                             │ assigned_incident_id│ recommended_resource_id,
       │                                             ▼                     │ resource_id
       │                       reports ──incident_id──▶ incidents ◀──incident_id── dispatch_decisions
       │                                                                    ▲
       └────────────────────────────────────────────────────────────────────┘

     audit_log: points to any row via (entity_type, entity_id)
     schema_migrations: which migration files have been applied
```

## 7.2 `resources`: everything that can be sent or used

| Column | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Unique number |
| `code` | TEXT UNIQUE | Short call sign, e.g. `AMB-04` |
| `name` | TEXT | e.g. "Ambulance 4" |
| `type` | TEXT CHECK | `ambulance`, `supply_truck`, `personnel` (response team), `shelter` |
| `status` | TEXT CHECK | `available`, `en_route`, `on_scene`, `out_of_service` |
| `location` | GEOGRAPHY(POINT) | Current position (GIST indexed) |
| `home_base` | TEXT | Area where it is stationed, e.g. "Egmore" |
| `capacity` | INT ≥ 0 | Patients / team size / relief kits / shelter beds |
| `current_load` | INT ≥ 0, ≤ capacity | How much of the capacity is in use |
| `capabilities` | TEXT[] (array) | Equipment, e.g. `{water_rescue}` |
| `assigned_incident_id` | FK → incidents | The incident it is working on (or empty) |
| `retired_at` | TIMESTAMPTZ | Set when an admin retires it (soft delete) |
| `created_at`, `updated_at` | TIMESTAMPTZ | Timestamps |

**Soft delete:** retiring sets `retired_at` instead of deleting the row, so past decisions that mention the
unit still make sense.

## 7.3 `users`

| Column | Meaning |
|---|---|
| `id`, `name`, `email` (unique) | Identity |
| `password_hash` | bcrypt hash, never the real password |
| `role` | `commander`, `responder` or `admin` (CHECK) |
| `resource_id` | FK → resources; which unit a responder crews |

## 7.4 `incidents`: one real-world event

| Column | Meaning |
|---|---|
| `title` | Short headline from triage |
| `type` | `flood`, `fire`, `structural_collapse`, `medical`, `road_blockage`, `power_outage`, `supply_shortage`, `other` |
| `severity` | 1–5 (Minor, Moderate, Serious, Severe, Critical) |
| `urgency_score` | 0–100 priority score |
| `urgency_reason` | The sentence explaining the score |
| `status` | `open` → `dispatched` → `on_scene` → `resolved` |
| `location`, `address` | Where (GIST indexed) |
| `report_count` | How many reports were merged into it |
| `confidence` | 0–1, how sure the classification is |
| `needs_review` | true = shows "Needs checking" |
| `classified_by` | `ai`, `rules` or `commander` |
| `triage_reason` | Why it was classified this way |
| `created_at`, `updated_at`, `last_report_at` | Times (`last_report_at` is used for the 60-minute merge window) |
| `dispatched_at`, `resolved_at` | Times for future response-time analytics |

## 7.5 `reports`: raw input from any channel

| Column | Meaning |
|---|---|
| `source` | `manual` (form), `social_media`, `weather_api` (reserved for the end-term weather feed) |
| `text` | What was reported |
| `location`, `address` | Where |
| `image_url` | Reserved for end-term image upload |
| `reporter` | Caller name or social media handle |
| `reported_at` | When |
| `incident_id` | FK → incidents; which incident it was attached to |
| `created_by` | FK → users; who typed it (for manual reports) |

## 7.6 `dispatch_decisions`: the agent's suggestion and the human's answer

| Column | Meaning |
|---|---|
| `incident_id` | Which incident |
| `recommended_resource_id` | Unit the agent suggested |
| `resource_id` | Unit actually sent (after the decision) |
| `agent_recommendation` | JSONB: the requirement and all candidates with ETA, distance, score, equipment |
| `rationale` | The plain-language reason |
| `human_action` | `pending`, `accepted`, `overridden`, `superseded` (replaced by a newer suggestion, or the incident was closed) |
| `override_reason` | The commander's reason when overriding |
| `decided_by`, `decided_at`, `created_at` | Who decided, and when |

The SRS data model (§7) lists exactly these: id, incident_id, resource_id, agent_recommendation,
human_action, rationale, timestamp.

## 7.7 `audit_log`

| Column | Meaning |
|---|---|
| `actor_type` | `agent`, `human` or `system` |
| `actor_name` | e.g. "Triage Agent", "Priya Natarajan" |
| `action` | Machine-readable code, e.g. `dispatch.accepted` |
| `entity_type`, `entity_id` | What it is about (incident 4, report 12, ...) |
| `summary` | One readable sentence |
| `details` | JSONB with extra data |
| `created_at` | When |

## 7.8 Indexes and why

| Index | Speeds up |
|---|---|
| GIST on `resources.location` | Nearest-unit search (KNN) |
| GIST on `incidents.location` | Duplicate search (`ST_DWithin`) |
| GIST on `reports.location` | Future spatial queries on reports |
| B-tree on `resources.status`, `incidents.status` | Filtering available units / active incidents |
| `reports.incident_id`, `dispatch_decisions.incident_id` | Loading an incident's reports and decisions |
| `audit_log.created_at`, `(entity_type, entity_id)` | History of one incident, newest entries |

## 7.9 Is the database normalised?
Yes, essentially third normal form: each fact is stored once (a unit's details only in `resources`; incidents
refer to units by id). Two deliberate exceptions, both for good reasons:
- `incidents.report_count` is a stored count (it could be computed) so the queue loads fast.
- `dispatch_decisions.agent_recommendation` is a JSON snapshot, because we must record what the agent saw
  *at that moment*, even if units move later. That is the point of an audit.

---

# Part 8: The agents and algorithms in detail

## 8.1 Triage Agent (`server/src/agents/triage/`)

Since the end-term, the Triage Agent classifies a whole **batch** of reports at once (see 8.2 for the batch).

### The graph (`triageGraph.ts`)

```
          START
            │
   [classify_with_ai] ─── some reports still unclassified ───▶ [classify_with_rules]
            │ every report answered   (no key / AI error /             │
            │                          answers missing)                │
            └─────────────────▶ [check_confidence] ◀──────────────────┘
                                         │
                                        END
```

**State** shared by all nodes: `items` (the reports of the batch, each with a number `ref`, the text, and its
**origin**: control room, social media or weather alert), `results` (one answer per report), `aiCalls`,
`aiError`.

- **classify_with_ai:** if there is no API key, it records "No Gemini API key configured" and moves on.
  Otherwise it sends the reports to Gemini in chunks of **40 per call** (a normal batch is one call). On an
  error it logs a warning; reports without an answer are simply left unclassified.
- **Conditional edge:** if every report has an answer, go to `check_confidence`; otherwise go to
  `classify_with_rules`, which classifies only the missing ones.
- **classify_with_rules:** keyword classifier (below), plus the relevance check `looksLikeEmergency()`.
- **check_confidence:** for each report `needsReview = (method is rules) OR (confidence <
  TRIAGE_REVIEW_THRESHOLD)`, default threshold **0.6**. If the AI was unsure, a sentence is added to the reason.

**Trusted origins:** reports typed in by control-room staff and weather alerts are **never** dropped as "not an
emergency" (`isTrusted()` in `types.ts`); only social media posts can be skipped.

### The AI classifier (`llmClassifier.ts`)
Input: a numbered list such as `[3] (social media) """Water entered..."""`. Output, with
`withStructuredOutput`, one entry per report: `{ ref, relevant, type, severity (1–5), confidence (0–1), title
(≤ 80 chars), reason (≤ 400 chars), locality }`. `locality` is the most specific Chennai place named in the
text (or empty); the prompt forbids guessing a place. Answers whose `ref` does not match a report are ignored.
The model is created once and reused; the time limit for a batch call is **90 seconds**.

**Model choice:** on 2026-11-29 `gemini-3.5-flash` took 55–87 seconds for a one-word answer on our free key,
so we switched to **`gemini-3.5-flash-lite`** (about 2–4 seconds). It is set in `GEMINI_MODEL` in `server/.env`.

### The keyword classifier (`ruleClassifier.ts`), step by step
1. **Type:** count how many keywords of each type appear in the text (whole words, any case). The type with
   the most hits wins. Ties go to the more life-threatening type, in this order: building collapse → fire →
   medical → flood → supply shortage → road blockage → power outage. No hits at all means `other`.
2. **Base severity** by type: collapse 5, fire 4, medical 3, flood 3, supply 2, road 2, power 2, other 2.
3. **Adjust severity:**
   - +1 if at least 1 danger word ("trapped", "children", "elderly", "help", "sos", ...)
   - +1 more if at least 3 danger words
   - −1 if at least 1 calming word ("minor", "no injuries", "under control", ...)
   - −1 more if at least 2 calming words
   - then keep it within 1–5
4. **Confidence:** 0.2 if no type keywords; otherwise 0.3 + 0.1 × hits, capped at **0.5**. It never passes
   the 0.6 threshold, so rule results always go to a human.
5. **Title:** the first sentence of the text, cut at 70 characters.
6. **Relevance** (`looksLikeEmergency`): a social media post counts as an emergency if it matches an incident
   type or contains a danger word. "Chennai rains are something else today!" matches neither, so it is skipped.

**Worked example:** *"Water entered our street in Velachery, almost waist deep now. Elderly couple ... trapped, please
send help"*
- flood hits: "water entered", "waist deep" = 2 → type flood
- base severity 3; danger words "trapped", "elderly", "help" = 3 → +1 +1 = 5
- confidence = 0.3 + 0.2 = 0.5 → Needs checking

**Known weakness (be honest in the viva):** keywords miss context. "Neighbours are trying to *help*" counts as
a danger word. This is exactly why rule results are always flagged, and why the AI mode exists.

### Finding the place (`locator.ts`)
Most social media posts have no GPS. For a report without coordinates:
1. the place name the AI found (e.g. "Usman Road, T. Nagar") is looked up with **Nominatim**, restricted to the
   Chennai box (`bounded=1`, so "Velachery" is never placed in another city);
2. otherwise the text (or the place name) is searched for one of our **36 Chennai localities**
   (`data/chennaiPlaces.ts`, with other spellings such as "T Nagar", "KK Nagar"), first one mentioned wins;
3. if both fail, the report goes to **Needs a location** (Part 19).

### Urgency score (`urgency.ts`)

```
score = severity × 15                     (max 75)
      + type points                       (collapse 15, fire 15, medical 12, flood 10,
                                           supply 6, road 5, power 5, other 3)
      + min(10, 2 × (report_count − 1))   (confirming reports, max 10)
      + waiting points (urgency aging)    (2 every 10 minutes without a unit, max 20)
      + commander change                  (−30 .. +30, with a reason)
      kept between 0 and 100
```

**Example:** flood, severity 5, 3 reports → 75 + 10 + min(10, 4) = **89**.
The text says: *"Severity 5 gives 75 pts, incident type gives 10 pts, 2 confirming reports add 4 pts."*
If it then waits 25 minutes for a unit, aging adds 4 points and the text continues *"..., waiting for a unit
adds 4 pts."* The aging values are `URGENCY_AGING_EVERY_MINUTES=10`, `URGENCY_AGING_POINTS=2`,
`URGENCY_AGING_MAX=20` in `server/.env`; aging stops once a unit has been sent.

**Why these weights?** Severity dominates (lives at risk matter most); type adds what severity alone misses
(a fire spreads faster than a power cut); corroboration adds confidence that the event is real and large;
aging stops an old incident from being starved by newer ones. They are simple on purpose: every number can
be explained, and they can be tuned with the analytics page.

## 8.2 Batch processing and deduplication (`modules/batches/batch.service.ts`)

**Working principle:** no report is processed on its own. Every source only *queues* reports; every
**60 seconds** (`BATCH_WINDOW_SECONDS`) the batch processor takes the whole queue and processes it together:

1. **Claim** every queued report (status `processing`, linked to a new row in `report_batches`).
2. **Reposts:** a social media text that appears twice in the batch (ignoring case, punctuation and links,
   `textKey()`) is used once; the copy is skipped as "a repost".
3. **Triage Agent** for the whole batch (8.1): one AI call.
4. **Relevance and location:** not relevant → skipped (with the reason); no location found → needs location.
5. **Group** the located reports: same type within **500 m** of the group's first report = one event
   (`groupReports()`; type `other` is never grouped).
6. **Deduplicate each group** against active incidents with PostGIS: the nearest active incident that has
   1. the **same type**,
   2. a location within **500 m** (`DEDUP_RADIUS_METERS`), checked with `ST_DWithin`, and
   3. a report in the last **60 minutes** (`DEDUP_WINDOW_MINUTES`), checked on `last_report_at`.
   Found → merge the whole group into it; not found → create one new incident from the group.
7. **Save and tell:** each report's outcome, an audit line per classification, one batch summary
   ("Batch #8: 36 reports -> 21 new incidents, 5 incidents updated, 1 needs a location, 3 skipped. Classified
   with 1 AI call."), live updates, and alerts for new severe incidents.

**When merging** (`mergeIntoIncident`):
- `report_count` + the number of reports in the group
- severity = the highest seen, *unless a commander has checked it*, in which case the commander's value is kept
- urgency is recomputed from all its parts (`recomputeUrgency`)
- confidence = the highest
- `needs_review` stays on only if the new reports are also uncertain
- `last_report_at` = now

**Why batches?** (1) **One AI call per batch** instead of one per report: our free Gemini quota allowed only a
handful of calls, and a burst of 36 reports now costs 1 call. (2) The AI sees the reports **together**.
(3) Grouping inside the batch merges a burst about the same event in one step. The cost is a delay of at
most one window (60 s) before a report appears, which is short for a control room.

**Why it is safe:** batches never overlap (the clock skips a tick while a batch is still running), so the
"find duplicate or create" step cannot race with itself. (This replaced the mid-term `oneAtATime` promise
queue.) If a batch fails, its reports go back into the queue; if the server stops mid-batch, they are put back
when it starts again.

## 8.3 Dispatch Agent (`server/src/agents/dispatch/`)

### What each incident type needs (`requirements.ts`)

| Incident type | Unit type | Preferred capability |
|---|---|---|
| medical | ambulance | `advanced_life_support` if severity ≥ 4 |
| fire | personnel | `fire_fighting` |
| flood | personnel | `water_rescue` |
| structural_collapse | personnel | `search_and_rescue` |
| road_blockage | personnel | `heavy_equipment` |
| power_outage | personnel | `electrical_repair` |
| supply_shortage | supply_truck | `food_and_water` |
| other | personnel or ambulance | — |

### The algorithm (`recommendUnits`)
1. **Find candidates (PostGIS KNN):** up to **8** units of the right type that are `available`, not retired
   and not full, ordered by `location <-> incident point`. The point is passed as a constant, so PostgreSQL
   can use the GIST index for nearest-first search.
2. **Capability check:** for each unit, list matched and missing capabilities. Sort: fewest missing first,
   then nearest. Keep the top **4** (the "shortlist").
3. **Real ETAs:** one OSRM **table** request gives road time and distance from all 4 to the incident.
4. **Score** (lower is better):
   `score = ETA in minutes + 10 × (number of missing capabilities) + 3 × (current_load ÷ capacity)`
   One missing capability counts like being 10 minutes further away; a completely full unit like 3 minutes.
5. **Sort** by score and **explain**.

**Reserved units (end-term, conflict resolution):** the agent can be given a list of units already suggested to
**more urgent** incidents. Those are never suggested here. If one of them would have scored best, it is still
included in the same OSRM request (no extra call), and the reason says so, e.g. *"BOAT-02 would be 3 min
faster, but it is kept for incident #5, which is more urgent."*

**Worked example (flood):**

| Unit | Road ETA | Missing | Load | Score |
|---|---|---|---|---|
| BOAT-02 | 8.8 min | 0 | 0 | **8.8** |
| BOAT-03 | 9.1 min | 0 | 0 | 9.1 |
| BOAT-01 | 10.9 min | 0 | 0 | 10.9 |
| ROAD-02 | 8.2 min | 1 (no boat) | 0 | 18.2 |

ROAD-02 is the fastest, but it has no boat, so BOAT-02 wins.

### The explanation text (`explain`)
- First line: *"BOAT-02 recommended: 9 min by road (6.5 km)"*, compared with the runner-up: *"2 min faster than
  BOAT-03"*, *"about the same time as BOAT-03"*, or, if the winner is slower, why it still wins (*"BOAT-03 is
  2 min closer but lacks water rescue boat"*).
- If the unit that looks nearest on the map is slower by road: *"SAR-01 looks nearer on the map but takes
  longer by road."*
- Equipment: *"Carries water rescue boat."*, or a warning when no suitable unit has it (naming a fully
  equipped unit further away, if one exists).
- If OSRM was unreachable: *"Road routing was unavailable, so times are rough estimates."*

The agent **only recommends**. The result is stored as a `pending` decision; nothing about the unit changes.

## 8.4 Routing Agent (`server/src/agents/routing/routingAgent.ts`)

| Function | Input | Output | OSRM service |
|---|---|---|---|
| `getEtasTo(origins[], destination)` | several unit positions, one incident | list of `{ durationSeconds, distanceMeters, source }` | `table` (one request for all) |
| `getRoute(from, to)` | one unit, one incident | `{ durationSeconds, distanceMeters, source, path[[lat,lng]...] }` | `route` (full geometry) |
| `getRouteOptions(from, to, n)` | one unit, one incident | the fastest route plus up to `n` alternatives (OSRM does not guarantee any) | `route` with `alternatives=n` |
| `getTripOrder(start, stops[])` | a truck's current stop and its later stops | the best visiting order | `trip` (`roundtrip=true&source=first`; the way back is ignored) |

**Fallback when OSRM fails** (timeout 8 s, error, or no road found):
distance = straight line × **1.4** (roads bend), time = distance at **25 km/h** (average city speed),
labelled `source: "estimate"`. The screen then shows "(estimate)".
**Coordinate order trap:** OSRM uses `lng,lat`; Leaflet uses `[lat, lng]`. The code converts between them.

## 8.5 Human decision (`dispatch.service.ts → decide`)

Inside **one transaction**:
1. Lock the decision row (`FOR UPDATE`). It must still be `pending`, else: *"This recommendation was already
   answered or replaced."*
2. For an override, the chosen unit must differ from the suggested one.
3. Lock the incident. It must still be `open`.
4. Lock the unit. It must exist, must not be a shelter, must be `available` and not retired, else: *"... is no
   longer available."*
5. Update the unit (`en_route`, linked to the incident), the incident (`dispatched`, `dispatched_at`) and the
   decision (`accepted`/`overridden`, who, when, reason).

After the commit: write the audit entry, broadcast the decision, unit and incident, send `task:assigned` and
an alert to the responder(s) linked to that unit, and announce `unit:dispatched` inside the server: the
vehicle simulation starts moving the unit and the Supervisor re-checks suggestions that wanted this unit.

## 8.6 Incident lifecycle (`incidents.service.ts → updateIncidentStatus`)

```
 open ──(accept/override)──▶ dispatched ──(Mark as arrived)──▶ on_scene ──(Mark as resolved)──▶ resolved
   │                              │                                                              ▲
   └────────────── "Close this incident" (no unit needed) ────────────────────────────────────────┘
                                  └───────────────── "Mark as resolved" ──────────────────────────┘
```

- **Arrived:** only allowed from `dispatched`, by the commander or the unit's responder. The unit becomes
  `on_scene`, its location is set to the incident's location, and the vehicle simulation stops.
- **Resolved:** the units become `available` and unlinked; any pending suggestion becomes `superseded`. The
  audit text differs: "Closed the incident without sending a unit" (from open) or "Marked the incident as
  resolved". **Exception (multi-stop trips):** a supply truck with more stops on its trip is not freed: it
  becomes `en_route` to its next stop, and its responder is told.
- **Responder:** "Resolved" on the phone is only accepted after "Arrived" (en route → on scene → resolved).

---

# Part 9: Backend, file by file

Paths are inside `server/src/`. "Called by" means which files use it; "calls" means what it uses.

## 9.1 Startup and configuration

| File | What it does | Input | Output | Connections |
|---|---|---|---|---|
| `index.ts` | **Starting point.** Tests the DB connection, creates the HTTP server, attaches Socket.IO, registers the crawler sources (off until switched on), connects the in-process events (simulation, Supervisor re-checks), starts the batch clock, resumes moving units, runs urgency aging every minute, listens on `PORT`, prints AI or keyword mode, shuts down cleanly on Ctrl+C. With `--serve-client` it also serves the built web app (production) | `.env` via `config/env.ts` | Running server on :4000 | calls `app.ts`, `realtime/socket.ts`, `events.ts`, batches, feeds, simulation |
| `app.ts` | **Builds the Express app**: security headers (with a content security policy that allows OpenStreetMap tiles), `/uploads` photos, public routes (`/api/health`, `/api/auth`), login wall, `/api/system`, all feature routers, and in production the web app with a fallback to `index.html` | — | Express app | uses every `*.routes.ts`, `middleware/*` |
| `config/env.ts` | Reads `.env`, **validates** every setting with zod (lists such as `MASTODON_TAGS` are split on commas), exits with a clear message if something is wrong | `process.env` | typed `env` object | used almost everywhere |
| `domain.ts` | The **vocabulary**: roles, resource types/statuses, incident types/statuses, report sources, **report platforms** (mock, mastodon, bluesky, telegram, open_meteo), **report statuses** (queued, processing, processed, needs_location, skipped), capabilities, labels | — | constants and types | used by routes, agents, seed |
| `events.ts` | **In-process events** between modules: `unit:dispatched`, `unit:arrived`, `unit:freed`, `blockage:reported`, `recheck:requested`. A service announces what happened; the simulation and the Supervisor react. Avoids modules importing each other in circles | — | `emitEvent`, `onEvent` | services emit; `index.ts` subscribes |

## 9.2 Database

| File | What it does | Input | Output | Connections |
|---|---|---|---|---|
| `db/pool.ts` | Shared connection pool; `query(sql, params)` and `withTransaction(work)`; NUMERIC → number | `DATABASE_URL` | query results | used by every service |
| `db/migrations/001_init.sql` | The mid-term **schema**: tables, CHECKs, foreign keys, GIST indexes, PostGIS extension | — | tables | run by `migrate.ts` |
| `db/migrations/002_batches_and_crawler.sql` | `report_batches`; reports get `platform`, `external_id` (unique per platform), `url`, `processing_status`, `skip_reason`, `triage`, `batch_id`, and an optional location; `crawler_state` (cursors) | — | tables | run by `migrate.ts` |
| `db/migrations/003_end_term.sql` | incidents get `urgency_aging`, `urgency_adjustment` (+ reason), `merged_into_id`; decisions get `requested_by` and `escalation`; users get `active`; `unit_stops` (truck trips); platform `open_meteo` | — | tables | run by `migrate.ts` |
| `db/migrate.ts` | **Migration runner**: applies each `.sql` file once, recorded in `schema_migrations`; `--reset` wipes everything first | files in `migrations/` | updated DB | `npm run db:migrate`, `db:reset` |
| `db/seed.ts` | **Demo data**: empties the tables, inserts 33 resources at Chennai coordinates and 6 users (hashed passwords), prints the logins | `data/chennaiPlaces.ts` | rows | `npm run db:seed`, `db:reset` |

## 9.3 Middleware and utilities

| File | What it does | Input | Output |
|---|---|---|---|
| `middleware/auth.ts` | `signToken`, `verifyToken`, `requireAuth` (reads the `Bearer` token, then reads the account fresh from `users` so a switched-off account or a changed role applies at once, and sets `req.user`), `requireRole(...roles)` | token, user | `req.user` or a 401/403 error |
| `middleware/validate.ts` | `validate(schema, data)`: returns clean typed data, or throws a 400 naming the wrong field | zod schema, raw data | typed data |
| `middleware/errorHandler.ts` | `notFoundHandler` (404), `errorHandler` (HttpError → its status; bad JSON → 400; photo too large → 400; anything else → logged, safe 500) | thrown errors | JSON error response |
| `utils/httpError.ts` | `HttpError` class and shortcuts `badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict` | message | error object |
| `utils/logger.ts` | Timestamped `info` / `warn` / `error` lines | text | console output |
| `utils/geo.ts` | `straightLineMeters` (haversine), `distanceToPathMeters` (point to route), `formatMinutes`, `formatKm` | coordinates | metres, text |
| `utils/text.ts` | `htmlToText` (Mastodon HTML → plain text), `textKey` (to spot reposts) | text | text |
| `utils/nominatim.ts` | The shared Nominatim client: one queue, 1.1 s apart, cache; `findPlaceInChennai(name)` (`bounded=1`) | place names | places |
| `utils/uploads.ts` | Where photos are stored (`server/uploads`), allowed types, random names, `saveUpload` (Telegram photos) | file data | `/uploads/...` address |

## 9.4 Real-time and alerts

| File | What it does | Connections |
|---|---|---|
| `realtime/socket.ts` | Socket.IO server; rejects connections without a valid JWT; room `user:<id>` for everyone, `control-room` for commanders/admins; `broadcast(event, data)` and `sendToUser(id, event, data)` | started by `index.ts`; used by every service |
| `modules/notifications/notify.ts` | **Alerts** (SRS 4.11): `notifyControlRoom` and `notifyUser` push a `notification` event (level urgent/warning/info, title, message, incident) | batches, Supervisor, simulation, dispatch |

## 9.5 Agents

| File | What it does | Input | Output | Called by / calls |
|---|---|---|---|---|
| `agents/triage/types.ts` | Shapes `Classification`, `BatchItem`, `TriageResult`; `ReportOrigin` and `isTrusted()` | — | types | all triage files |
| `agents/triage/triageGraph.ts` | **Triage Agent** graph for a batch; exports `runBatchTriage(items)` | reports of a batch | one result per report, AI calls used | called by `batch.service.ts`; calls both classifiers |
| `agents/triage/llmClassifier.ts` | Gemini with structured output; `isAiConfigured()`, `classifyBatchWithAi(items)` | numbered reports | answers by `ref` | `triageGraph.ts`, `app.ts`, `index.ts`, `checkAi.ts` |
| `agents/triage/ruleClassifier.ts` | Keyword fallback `classifyWithRules(text)` and relevance `looksLikeEmergency(text)` | text | Classification / yes-no | `triageGraph.ts` |
| `agents/triage/locator.ts` | `locateReport(text, aiPlace)` (Nominatim, then the locality list) and `findKnownLocality(text)` | text | location or null | `batch.service.ts` |
| `agents/triage/urgency.ts` | `computeUrgency({ severity, type, reportCount, agingPoints, adjustment })`, `agingPointsFor(...)` | numbers | `{ score, reason }` | `incidents.service.ts`, `batch.service.ts` |
| `agents/triage/checkAi.ts` | `npm run ai:check`: sends a batch of 2 sample reports in one call and prints the answers or the error | `.env` | console output | standalone |
| `agents/dispatch/requirements.ts` | `requirementFor(type, severity)` → unit types + capabilities | incident type, severity | Requirement | `dispatchAgent.ts` |
| `agents/dispatch/dispatchAgent.ts` | **Dispatch Agent** `recommendUnits(incident, reserved)`: KNN query, capability sort, ETAs, score, explanation, conflict note | Incident, reserved units | `{ requirement, candidates[], rationale, conflict }` or `null` | `dispatch.service.ts`; calls `routingAgent.ts` |
| `agents/routing/routingAgent.ts` | **Routing Agent** `getEtasTo`, `getRoute`, `getRouteOptions` (alternatives), `getTripOrder` (OSRM trip), with the estimate fallback | coordinates | ETAs / routes / order | dispatch, simulation, responder routes |
| `agents/routing/rerouting.ts` | The re-routing rule: `chooseClearRoute` and `blockageAffectsTrip` (pure functions, unit tested) | routes, blockages | chosen route | `vehicleSim.ts` |
| `agents/supervisor/supervisorGraph.ts` | **Supervisor Agent** graph: `process_batch` → `pick_waiting` → `recommend_units` → `escalate`; `runSupervisor('batch' / 'recheck')`, runs never overlap | — | batch summary | batch clock, events |

## 9.6 Feature modules (`modules/`)

| File | What it does | Endpoints / exports |
|---|---|---|
| `auth/auth.routes.ts` | Login (bcrypt check → JWT; switched-off accounts refused); restore session | `POST /api/auth/login`, `GET /api/auth/me` |
| `reports/reports.routes.ts` | Form reports (queued), recent, one report, needs-location list, pin, dismiss | `POST /api/reports`, `GET /api/reports/recent`, `/needs-location`, `/:id`, `POST /:id/location`, `/:id/dismiss` |
| `reports/reports.service.ts` | **The report queue**: `queueReport` (insert as queued; same platform post id → ignored), `publishReport`, lists, `setReportLocation`, `dismissReport` | used by routes, feeds, crawler |
| `batches/batch.service.ts` | **The batch processor** `processBatch()` (Part 8.2), `groupReports`, merge/create, batch lists | used by the Supervisor |
| `batches/batchScheduler.ts` | **The batch clock**: every `BATCH_WINDOW_SECONDS` runs the Supervisor graph; puts unfinished reports back in the queue at startup | started by `index.ts` |
| `batches/batchStatus.ts` | Next batch time, reports waiting, last batch; `publishBatchStatus()` (`batch:status`) | used by queue and clock |
| `batches/batches.routes.ts` | Batch status, list and details | `GET /api/batches/status`, `GET /api/batches`, `GET /api/batches/:id` |
| `incidents/incidents.routes.ts` | Queue, details, review, **priority**, status, **merge**, **split** | `GET /api/incidents`, `GET /:id`, `PUT /:id/classification`, `PUT /:id/priority`, `POST /:id/status`, `POST /:id/merge`, `POST /:id/split` |
| `incidents/incidents.service.ts` | Queue and details; `recomputeUrgency`; `reviewClassification`; `setPriorityAdjustment`; `updateIncidentStatus` (with truck next stop); `mergeIncidents`; `splitIncident`; `applyUrgencyAging` | used by routes, batches, dispatch, responder |
| `resources/resources.routes.ts` + `.service.ts` | Resource list/summary/one/create/update/retire/restore; status lock while assigned | `/api/resources...` |
| `dispatch/dispatch.routes.ts` | Recommend / accept / override / add stop / redirect (**commander only**); decisions, route (from the simulation when moving), trucks on trips | `/api/dispatch/...` |
| `dispatch/dispatch.service.ts` | `createRecommendation` (reserved units, escalation policy), `decide`, `addTripStop` (+ `reorderTrip`), `redirectUnit`, `listTrucksOnFoodTrips` | used by routes and the Supervisor |
| `simulation/vehicleSim.ts` | **Vehicle simulation** and **re-routing**: `startTrip`, `stopTrip`, `getActiveRoute`, `handleBlockage`, `resumeTrips`; every second saves positions and pushes `unit:moved` | events from `index.ts` |
| `responder/responder.routes.ts` | The responder's task (incident, reports, route, stops) and status buttons | `GET /api/responder/task`, `POST /api/responder/status` |
| `feeds/crawler.ts` | **The crawler**: on/off switch, source status, polling loop with backoff, cursors, age filter | `GET /api/feeds/crawler`, `POST .../start, /stop` |
| `feeds/sources/mastodon.ts`, `bluesky.ts`, `telegram.ts`, `weather.ts` | One file per source (Part 19) | — |
| `feeds/socialFeed.ts` | The **demo feed**: posts the next sample every 5 s into the queue | `GET /api/feeds/social`, `POST .../start, /stop, /rewind` |
| `feeds/floodScenario.ts` | Queues the whole flood scenario at once | `POST /api/feeds/scenario/flood` |
| `uploads/uploads.routes.ts` | Photo upload with multer (JPG/PNG/WebP, `UPLOAD_MAX_MB`) | `POST /api/uploads` |
| `users/users.routes.ts` | Accounts (admin): add, edit, link a responder to a unit, new password, switch off/on | `/api/users...` |
| `audit/audit.service.ts` + `audit.routes.ts` | `logAudit`, `getIncidentHistory`, `listAudit` (decision log with filters and paging) | `GET /api/audit` |
| `analytics/analytics.service.ts` + `.routes.ts` | After-action figures in plain SQL | `GET /api/analytics?days=` |
| `geocode/geocode.routes.ts` | Address search and reverse lookup through `utils/nominatim.ts` | `GET /api/geocode/search`, `/reverse` |

## 9.7 Demo data (`data/`)

| File | Content |
|---|---|
| `chennaiPlaces.ts` | 36 Chennai localities with coordinates looked up from OpenStreetMap |
| `socialPosts.ts` | The 26 posts of the **demo feed**. Some describe the same event from slightly different spots (`dLat`/`dLng` offsets of about 50–150 m): Velachery ×3, Saidapet ×2, T. Nagar fire ×2, Mylapore collapse ×2, Royapuram food ×2, Tambaram medical ×2, Madipakkam ×2 |
| `floodScenario.ts` | The 36 reports of the **one-click flood scenario**: clusters, chatter, road blockages, nearby food shortages, and two posts without GPS |

**Seeded resources (33):** 9 ambulances (AMB-01…09, one out of service), 14 response teams (FIRE ×4,
BOAT ×4, SAR ×2, ROAD ×2, ELEC ×2), 4 supply trucks (TRK-01…04), 6 shelters (SHL-01…06).
**Seeded users (6):** 1 commander, 1 admin, 4 responders linked to AMB-01, FIRE-01, BOAT-01 and TRK-01.

## 9.8 Tests (`server/test/`)

| File | What it checks |
|---|---|
| `logic.test.ts` | Urgency score and aging, keyword rules and relevance, trusted origins, locality finder, HTML cleaning and repost keys, path distance, the re-routing rule, unit requirements |
| `grouping.test.ts` | Grouping reports inside a batch (same type within 500 m; "other" never grouped) |
| `api.test.ts` | The main flows through real HTTP requests on a separate `drrc_test` database: login and roles, queue → batch → incidents (merge, chatter, repost, place from text, needs location, pin), recommend/accept/resolve, the Supervisor (no unit twice), priority, split/merge, accounts, decision log, analytics |

---

# Part 10: Frontend, file by file

Paths are inside `client/src/`.

## 10.1 Entry, routing and data layer

| File | What it does | Connections |
|---|---|---|
| `main.tsx` | Starting point: loads Leaflet's CSS and our global CSS, renders `<App/>` | → `App.tsx` |
| `App.tsx` | Wraps everything in `AuthProvider` and `SocketProvider`; defines the pages and who may open them; each page is **loaded on first use** (`React.lazy`) so the first download is small | → pages, `auth/`, `hooks/SocketContext.tsx` |
| `api/client.ts` | `api.get/post/put/upload`: adds the token, calls `/api/...`, turns errors into `ApiError` with the server's message, logs out on 401; `tokenStore` (localStorage key `drrc_token`) | used everywhere data is loaded |
| `api/types.ts` | TypeScript shapes of everything the API returns | used everywhere |
| `auth/AuthContext.tsx` | Holds the logged-in user and token; `login()`, `logout()`; restores the session via `GET /auth/me` | Layout, pages, `RequireRole`, `SocketContext` |
| `auth/RequireRole.tsx` | Page guard: "Loading...", logged-out users to `/login`, wrong role to their own home page | `App.tsx` |
| `hooks/SocketContext.tsx` | Opens **one** Socket.IO connection with the token while logged in; `{ socket, connected }` | Layout, `useLiveData`, pages |
| `hooks/useLiveData.ts` | Loads incidents, resources, demo feed, crawler and batch status, the needs-location list and the triage mode; applies live events (including unit movement); reloads after a reconnect | DashboardPage |
| `hooks/useNow.ts` | The current time, refreshed regularly (every second for countdowns) | lists, countdowns |
| `lib/labels.ts` | Readable words for every code, including platforms, report statuses, source states and escalation reasons; `homePathFor(role)` | everywhere |
| `lib/format.ts` | `timeAgo`, `clockTime`, `minutes`, `km`, `shortAddress` | components |
| `lib/mapStyle.ts` | Map colours, unit icon, pin icon, Chennai centre | maps |
| `styles/global.css` | Colour tokens, buttons, forms, badges, cards, tables, side drawer, map markers | all pages |

## 10.2 Pages

| File | Screen | What it does |
|---|---|---|
| `pages/LoginPage.tsx` | Login | Email and password; demo account links (development only) |
| `pages/DashboardPage.tsx` | Dashboard (commander, admin) | Intake panel + needs-location + queue / map / incident or resource panel; the selected incident is in the address (`/?incident=12`) |
| `pages/NewReportPage.tsx` | Log a report | Text, reporter, optional photo, location; the report is queued, the page counts down to the batch and then shows the result |
| `pages/DecisionLogPage.tsx` | Decision log (commander, admin) | The audit trail with filters (who, area, search) and "Load older entries" |
| `pages/AnalyticsPage.tsx` | Analytics (commander, admin) | Key figures, agent acceptance, classification, batches, by type, unit utilisation, response time per incident, sources |
| `pages/ResourcesPage.tsx` | Resources (admin) | Table, filters, live updates, Add/Edit drawer, Retire/Bring back |
| `pages/UsersPage.tsx` | Users (admin) | Accounts table, Add/Edit drawer (role, linked unit, new password), Switch off/on |
| `pages/ResponderPage.tsx` | My unit (responder, phone) | Unit, task, steps, live ETA, map with route, trip stops, reports with photos, **Arrived** / **Resolved** |

## 10.3 Components

| File | What it does | Sends to the server |
|---|---|---|
| `components/Layout.tsx` | Top bar: links per role, Live indicator, user, **Alerts**, Log out; the urgent alert banner | — |
| `components/Notifications.tsx` | `useAlerts()`, `AlertsButton`, `AlertBanner`: live alerts list and banner | — |
| `components/IntakePanel.tsx` | Social media monitoring switch and sources, demo feed, **Run flood scenario**, batch countdown and last batch with details | `POST /feeds/crawler/...`, `POST /feeds/scenario/flood`, `GET /batches/:id` |
| `components/FeedControl.tsx` | Demo feed: Start/Pause/Resume/Reset/Replay | `POST /feeds/social/...` |
| `components/NeedsLocationList.tsx` | Reports without a location; "Set location" drawer with a map; Dismiss | `POST /reports/:id/location`, `/dismiss` |
| `components/IncidentList.tsx` | The queue: cards, filters, score, badges ("Needs checking", "Unit suggested", "Needs your decision") | — |
| `components/MapView.tsx` | Leaflet map: incidents, units (moving live), route, legend | — |
| `components/ResourcePanel.tsx` | Unit counts by status; units by type; shelters | — |
| `components/IncidentPanel.tsx` | Details of one incident; loads details and decisions; reloads when the live version changes | — |
| `components/IncidentTools.tsx` | `PrioritySection` (change priority), `MergeTool`, `ReportsSection` (photos, split) | `PUT /incidents/:id/priority`, `POST /incidents/:id/merge`, `/split` |
| `components/ClassificationReview.tsx` | Who classified it; "Yes, looks right" / "No, change it" | `PUT /incidents/:id/classification` |
| `components/DispatchSection.tsx` | Suggestion (with "Needs your decision"), Send, Choose another unit, ETA of the moving unit, trip stops, Mark as arrived/resolved, close without a unit | `POST /dispatch/...`, `POST /incidents/:id/status` |
| `components/DispatchExtras.tsx` | `AddToTruckTrip`, `RedirectUnit` | `POST /dispatch/incidents/:id/add-stop`, `POST /dispatch/units/:id/redirect` |
| `components/LocationPicker.tsx` | Small map: click to drop or move a pin | — |
| `components/ResourceForm.tsx` | Add/edit a resource | `POST/PUT /resources` |

Each component's styling is in a `.css` file with the same name.

## 10.4 Component tree

```
main.tsx
└── App.tsx  (AuthProvider → SocketProvider → Routes, pages loaded on demand)
    ├── LoginPage
    └── Layout (top bar, AlertsButton, AlertBanner)
        ├── DashboardPage  ── useLiveData()
        │   ├── IntakePanel ── FeedControl
        │   ├── NeedsLocationList ── LocateDrawer ── LocationPicker
        │   ├── IncidentList
        │   ├── MapView
        │   └── IncidentPanel  (when an incident is selected)
        │       ├── PrioritySection, ClassificationReview
        │       ├── DispatchSection ── Recommendation / ChooseUnit, AddToTruckTrip, RedirectUnit
        │       └── ReportsSection, MergeTool
        │      or ResourcePanel     (when nothing is selected)
        ├── NewReportPage ── LocationPicker
        ├── DecisionLogPage, AnalyticsPage
        ├── ResourcesPage ── ResourceForm ── LocationPicker
        ├── UsersPage ── UserForm
        └── ResponderPage (map with route)
```

---

# Part 11: How the files connect (call chains)

## 11.1 Login
```
LoginPage → AuthContext.login() → api.post('/auth/login')
  → Vite proxy → app.ts → auth.routes.ts: validate → SELECT user → bcrypt.compare → active? → signToken
  ← { token, user } → tokenStore.set → navigate to the role's home page
  → SocketProvider sees the token → opens the socket → socket.ts checks the JWT → joins rooms
```

## 11.2 Manual report (queued, then batched)
```
NewReportPage → (photo? api.upload('/uploads') → multer → { url }) → api.post('/reports', { ..., imageUrl })
  → requireAuth → reports.routes.ts (role C/A, zod) → reports.service.queueReport → INSERT (queued)
  ← { reportId, status: 'queued', nextBatchAt } → countdown on the page
  ... at the next tick: batchScheduler → runSupervisor('batch') → batch.service.processBatch (chain 11.3)
  → publishReport → socket 'report:updated' { report, incident, merged } → the page shows the result
```

## 11.3 A batch (every 60 s)
```
batchScheduler.tick → supervisorGraph: process_batch
  → processBatch: claim queued reports → reposts → triageGraph.runBatchTriage (1 Gemini call | rules)
  → locator.locateReport (Nominatim | locality list) → groupReports
  → per group: ST_DWithin search → mergeIntoIncident | createIncident (+ recomputeUrgency)
  → UPDATE reports (status, triage) → audit (report.classified, report.merged, incident.created, batch.processed)
  → publishIncident → notifyControlRoom (new severe) → 'blockage:reported' for road blockages
  → publishReport for every report
→ pick_waiting → recommend_units (dispatch.service.createRecommendation with reserved units)
→ escalate (alerts for "Needs your decision", audit supervisor.run)
```

## 11.4 Crawler and demo feed
```
IntakePanel "Turn on" → POST /feeds/crawler/start → crawler.startCrawler → each configured source polls:
  mastodon.ts  GET /api/v1/timelines/tag/{tag}?min_id=<cursor>   → queueReport (platform 'mastodon')
  bluesky.ts   createSession once → searchPosts?q&sort=latest&since → queueReport ('bluesky')
  telegram.ts  getUpdates?offset&timeout=50 (long polling)        → queueReport ('telegram') + reply
  weather.ts   Open-Meteo hourly rain / gusts                     → queueReport (source 'weather_api')
  → saveCursor → publishCrawlerStatus ('crawler:status')
FeedControl "Start" → POST /feeds/social/start → socialFeed: every 5 s → queueReport ('mock')
"Run flood scenario" → POST /feeds/scenario/flood → floodScenario.queueFloodScenario (36 at once)
```

## 11.5 Recommend (commander)
```
DispatchSection "Find the best unit" → POST /dispatch/incidents/:id/recommend
  → dispatch.service.createRecommendation → getIncident (must be open)
      → unitsReservedAbove (units suggested to more urgent incidents)
      → dispatchAgent.recommendUnits → requirementFor → KNN SQL → capability sort
          → routingAgent.getEtasTo (OSRM table | estimate) → score → explain (+ conflict note)
      → escalation policy → transaction: old pending → superseded; INSERT decision (pending)
      → audit → broadcast('decision:updated') → publishIncident
  → onShowRoute(unit) → GET /dispatch/route → MapView draws it
```

## 11.6 Accept / override, the unit moves
```
"Send BOAT-02" → POST /dispatch/decisions/:id/accept   (or /override { resourceId, reason })
  → dispatch.service.decide → transaction with FOR UPDATE locks (decision, incident, unit)
  → audit → broadcast decision, resource, incident → task:assigned + alert to the responder
  → emitEvent('unit:dispatched') → vehicleSim.startTrip (chooseRoute: OSRM alternatives, avoid blockages)
                                 → runSupervisor('recheck')
  → every second: vehicleSim.tick → UPDATE resources (positions) → 'unit:moved' → maps and phone move
  → on reaching the incident: audit unit.reached + alerts ("confirm with Mark as arrived")
```

## 11.7 Arrived / resolved / close (commander or responder)
```
DispatchSection → POST /incidents/:id/status { on_scene | resolved }
ResponderPage   → POST /responder/status { on_scene | resolved }  (own unit's incident only)
  → incidents.service.updateIncidentStatus (transaction + lock)
      on_scene: unit on scene at the incident → emit unit:arrived → simulation stops
      resolved: next truck stop? → unit en route to it (emit unit:dispatched) : unit available (emit unit:freed)
  → audit → publish units + incident → task:updated to the crew
```

## 11.8 Road blocked → re-routing
```
batch creates/updates a road_blockage incident → emitEvent('blockage:reported')
  → vehicleSim.handleBlockage: for each moving unit whose road ahead passes within 200 m
      → getRouteOptions(here → incident, 3 alternatives) → chooseClearRoute
      → clear route: switch, audit dispatch.rerouted, alerts | none: audit dispatch.route_blocked, alert
```

## 11.9 Commander tools
```
PrioritySection → PUT /incidents/:id/priority { adjustment, reason } → setPriorityAdjustment → recomputeUrgency
MergeTool       → POST /incidents/:id/merge { intoId } → mergeIncidents (reports move, source closed)
ReportsSection  → POST /incidents/:id/split { reportIds } → splitIncident (new incident, marked for checking)
AddToTruckTrip  → POST /dispatch/incidents/:id/add-stop { resourceId } → addTripStop → reorderTrip (OSRM trip)
RedirectUnit    → POST /dispatch/units/:id/redirect { incidentId } → redirectUnit (old incident back to the queue)
NeedsLocation   → POST /reports/:id/location → re-queued for the next batch
```

## 11.10 Admin edits a resource or an account
```
ResourceForm → POST /resources | PUT /resources/:id → resources.service → broadcast('resource:updated')
UserForm     → POST /users | PUT /users/:id | POST /users/:id/password | /deactivate | /activate → audit
```

---

# Part 12: Real-time updates

## 12.1 Events

| Event | Sent to | When | Payload |
|---|---|---|---|
| `incident:updated` | `control-room` | Created, merged, reviewed, recommended, dispatched, status changed, aged, re-prioritised | Incident |
| `resource:updated` | `control-room` | Added, edited, retired/restored, dispatched, arrived, freed | Resource |
| `decision:updated` | `control-room` | Recommendation created or answered | DispatchDecision |
| `report:updated` | `control-room` | After its batch, or when pinned / dismissed / located from Telegram | `{ report, incident?, merged? }` |
| `batch:status` | `control-room` | Report queued, batch started/finished | next batch time, reports waiting, last batch |
| `crawler:status` | `control-room` | Monitoring switched, each poll | each source's state |
| `feed:status` | `control-room` | Demo feed started, paused, rewound, each post | `{ running, posted, total, intervalSeconds }` |
| `unit:moved` | `control-room` and the unit's responder | Every second while a unit drives | position, remaining metres and seconds |
| `notification` | `control-room` or one user | Alerts | level, title, message, incident |
| `task:assigned` | the unit's responder | A unit is sent (or redirected, or gets an extra stop) | `{ incident, resource }` |
| `task:updated` | the unit's responder | Next stop, new route, task finished | `{ resourceId }` |

## 12.2 How the browser stays correct
1. **Initial load over REST** when the dashboard opens (`useLiveData.reload`).
2. **Apply events**: an updated item replaces the old one (or is added); a resolved incident or retired unit
   is removed; the queue is re-sorted; a moving unit's marker is moved.
3. **After a reconnect**, everything is reloaded, in case events were missed while offline. (The "Log a
   report" page also asks once for its report's result after a reconnect.)
4. The **Live / Reconnecting...** indicator in the top bar shows the connection state.

## 12.3 Why not just refresh every few seconds (polling)?
Polling wastes requests when nothing changes and is still late when something does. WebSockets push changes
the moment they happen, meeting the SRS target of 1–2 seconds. (The crawler does poll the social platforms,
because that is the only way those public APIs can be read without a public web address.)

---

# Part 13: Security

| Threat | Protection | Where |
|---|---|---|
| Stolen password database | Only bcrypt hashes stored | `seed.ts`, `auth.routes.ts`, `users.routes.ts` |
| Guessing which emails exist | Same message for wrong email and wrong password | `auth.routes.ts` |
| Faked login | Signed JWT, verified on every request and socket connection; expires in 12 h. The account is also re-read from the database each time, so switching it off or changing its role works immediately (open live connections are closed) | `middleware/auth.ts`, `socket.ts`, `users.routes.ts` |
| A person who should no longer have access | An admin switches the account off: no new login, and the session ends at the next page load | `users.routes.ts`, `auth.routes.ts` |
| Doing things your role should not | Server-side `requireRole` (an admin calling dispatch gets 403); responders only see and update their own unit's task | routes |
| Invalid or malicious input | zod validation on every endpoint; database CHECK constraints | routes, migrations |
| Bad uploads | Only JPG/PNG/WebP (checked by the file's first bytes, not just its claimed type), at most `UPLOAD_MAX_MB`, random file names; a report only accepts our own `/uploads/...` addresses | `uploads.routes.ts`, `reports.routes.ts` |
| SQL injection | Parameterised queries (`$1, $2`): user text is never pasted into SQL | all services |
| Other websites calling our API | CORS allows only `CLIENT_ORIGIN` | `app.ts` |
| Common web attacks | helmet security headers and a content security policy (only our own files plus OpenStreetMap tiles) | `app.ts` |
| Leaking error details | Unknown errors return a generic 500; details only in the server log | `errorHandler.ts` |
| Secrets in the code | Secrets live in `server/.env`, which is git-ignored; `.env.example` has no secrets; the Telegram token is never logged | `.gitignore`, `telegram.ts` |
| Double-booking a unit | Transactions and row locks; the Supervisor never suggests one unit for two incidents | `dispatch.service.ts`, `supervisorGraph.ts` |

**Known improvements** (see IMPROVEMENT_SCOPE): rate-limit logins, store the token in an httpOnly cookie
instead of localStorage, add refresh tokens and password reset by email, use HTTPS in production, and serve
photos only to logged-in users (today a photo address is public, but cannot be guessed).

---

# Part 14: Configuration and commands

## 14.1 `server/.env` (copy of `.env.example`)

| Setting | Default | Meaning |
|---|---|---|
| `PORT` | 4000 | Backend port |
| `CLIENT_ORIGIN` | http://localhost:5173 | Web app address allowed by CORS |
| `DATABASE_URL` | postgres://postgres:postgres@localhost:5432/drrc | Database user, password, host, port, name |
| `JWT_SECRET` | (random) | Secret for signing login tokens, at least 16 characters |
| `JWT_EXPIRES_IN` | 12h | Session length |
| `GEMINI_API_KEY` | (empty) | Empty = keyword mode |
| `GEMINI_MODEL` | gemini-3.5-flash-lite | Which Gemini model (changed from gemini-3.5-flash, which was too slow on our key) |
| `OSRM_URL` | https://router.project-osrm.org | Routing server |
| `NOMINATIM_URL` | https://nominatim.openstreetmap.org | Geocoding server |
| `DEDUP_RADIUS_METERS` | 500 | Merge distance |
| `DEDUP_WINDOW_MINUTES` | 60 | Merge time window (whole minutes) |
| `TRIAGE_REVIEW_THRESHOLD` | 0.6 | Below this confidence → Needs checking |
| `SOCIAL_FEED_INTERVAL_SECONDS` | 5 | Seconds between demo feed posts |
| `BATCH_WINDOW_SECONDS` | 60 | Reports are collected this long, then processed together |
| `CRAWL_MAX_AGE_MINUTES` | 60 | Crawled posts older than this are ignored |
| `MASTODON_INSTANCE` / `MASTODON_TAGS` / `MASTODON_POLL_SECONDS` | mastodon.social / chennairains, chennaifloods, chennaiflood, chennairain / 60 | Mastodon hashtags (no account needed) |
| `BLUESKY_SERVICE` / `BLUESKY_IDENTIFIER` / `BLUESKY_APP_PASSWORD` / `BLUESKY_QUERIES` / `BLUESKY_POLL_SECONDS` | bsky.social / (empty) / (empty) / chennai flood, chennai rain, chennai waterlogging / 60 | Bluesky search (needs a login; empty = "not set up") |
| `TELEGRAM_BOT_TOKEN` | (empty) | The control room's Telegram bot (empty = "not set up") |
| `OPEN_METEO_URL` / `WEATHER_POLL_MINUTES` | api.open-meteo.com / 15 | Weather alerts |
| `WEATHER_RAIN_MM_PER_HOUR` / `WEATHER_GUST_KMH` | 7.6 / 62 | Alert when rain in the last hour or wind gusts reach these |
| `URGENCY_AGING_EVERY_MINUTES` / `URGENCY_AGING_POINTS` / `URGENCY_AGING_MAX` | 10 / 2 / 20 | Urgency aging |
| `SUPERVISOR_MAX_RECOMMENDATIONS` | 15 | Most suggestions the Supervisor prepares in one run |
| `SIM_SPEED_FACTOR` | 10 | Units move this many times faster than real time on the map |
| `REROUTE_CLEARANCE_METERS` | 200 | A new route must stay this far from road blockages |
| `UPLOAD_MAX_MB` | 5 | Largest photo |

If a value is missing or invalid, the server refuses to start and prints which setting is wrong.

## 14.2 Commands (run from the project root)

| Command | What it does |
|---|---|
| `npm run setup` | Install all libraries (root, server, client). **Needed after every fresh download** (plain `npm install` at the root is not enough) |
| `npm run db:reset` | Delete everything, recreate the tables, load the demo data |
| `npm run db:migrate` | Apply new migration files only |
| `npm run db:seed` | Reload the demo data (keeps the tables) |
| `npm run dev` | Start the backend (:4000) and the frontend (:5173) together (development) |
| `npm run build` | Build the web app for production (into `client/dist`) |
| `npm start` | Production: one server on :4000 serves the web app, the API and live updates (run `npm run build` first) |
| `npm test` | Run the 38 automated tests (uses its own `drrc_test` database) |
| `npm run ai:check` | Test the Gemini key with one small batch |
| `npm run typecheck` | Type-check the server and build the client |

Ports in development: **5173** is the web app (open this in the browser); **4000** is the API and live updates.
In production everything is on **4000**.

---

# Part 15: Requirements coverage (SRS → what we built)

| SRS section | Requirement | Status | Notes |
|---|---|---|---|
| §2 | Four roles | ✅ | Commander, Admin, Responder logins; "Report Intake" = the crawler, demo feed, form and batch processor |
| §2 | Admin manages users and resources | ✅ | Users page and Resources page |
| §3 | REST + WebSockets | ✅ | Express + Socket.IO |
| §4.1 | Manual form | ✅ | With address search, map pin and optional photo |
| §4.1 | Social media feed | ✅ | Real crawler (Mastodon, Bluesky, Telegram) + the demo feed + one-click flood scenario |
| §4.1 | Weather/hazard API feed | ✅ | Open-Meteo rain and wind alerts |
| §4.1 | Location, text, optional image, timestamp, source | ✅ | Photos from the form and Telegram; location found from text when missing |
| §4.1 | Deduplication with report count as a severity signal | ✅ | Inside each batch and against active incidents (`ST_DWithin` + time window) |
| §4.2 | Classify type + severity with NLP | ✅ | Gemini, one call per batch, keyword fallback |
| §4.2 | Urgency from severity, reports, type | ✅ | `urgency.ts` |
| §4.2 | Flag low confidence for review | ✅ | "Needs checking" + commander confirm/correct |
| §4.3 | Live queue ranked by urgency | ✅ | |
| §4.3 | Re-compute as conditions change (aging) | ✅ | Every minute for incidents waiting for a unit |
| §4.3 | Manual re-prioritise, merge/split | ✅ | Change priority with a reason; merge; split |
| §4.4 | Resources with type, location, status, capacity, capabilities; add/edit/retire | ✅ | |
| §4.5 | Proximity, capability, load; real ETA; ranked recommendation with rationale; approval updates status and pushes a task | ✅ | |
| §4.6 | Road routes and ETAs | ✅ | OSRM table + route |
| §4.6 | Multi-stop routing | ✅ | Supply trucks, OSRM trip service |
| §4.6 | Live re-routing (blocked road, higher-priority interrupt) | ✅ | OSRM alternatives around blockages (or an alert); commander redirect |
| §4.7 | Supervisor: coordinate agents, resolve conflicts, escalate | ✅ | LangGraph Supervisor graph |
| §4.7 | Log of every agent decision and human response | ✅ | `audit_log` + History + Decision log |
| §4.8 | Live map, queue with one-click accept/override, resource panel | ✅ | |
| §4.8 | Decision log page | ✅ | Filters and paging |
| §4.9 | Responder mobile view (task, route, status) | ✅ | Arrived / Resolved from the phone |
| §4.10 | Vehicle movement simulation | ✅ | Along the OSRM path, `SIM_SPEED_FACTOR` faster |
| §4.11 | Notifications | ✅ | In-app alerts for the control room and responders |
| §4.12 | Analytics | ✅ | Response times, utilisation, acceptance rate |
| §5 | Real-time 1–2 s | ✅ | WebSocket push (reports themselves wait for the 60 s batch, by design) |
| §5 | Explainability | ✅ | Reasons for triage, score, dispatch, conflicts, batches |
| §5 | Human override | ✅ | No automatic dispatch |
| §5 | Auditability | ✅ | Timestamped audit log |
| §5 | Geospatial indexing | ✅ | GIST + `ST_DWithin` + KNN |
| §6 | Tech stack | ✅ | Every layer from the SRS options |
| §7 | Data model | ✅ | All five entities, with extra useful fields |
| §9 | Demo scenario | ✅ | One-click flood scenario |

✅ done

---

# Part 16: Testing, limitations and future work

## 16.1 How the build was checked (be accurate in the viva)
- **Automated tests:** `npm test` runs **38 tests** with Node's built-in test runner: 23 unit tests of the pure
  logic and 15 API tests of whole flows on a separate `drrc_test` database (keyword mode, routing estimates,
  so results do not depend on the internet). All pass.
- **Type checking:** the whole server and client compile without type errors (`npm run typecheck`).
- **Live API checks:** scripted runs against the real server: the flood scenario (36 reports → 1 AI call →
  21 new incidents, 5 updated, 1 needs a location, 3 skipped), Supervisor suggestions with no unit twice,
  moving units, responder flow, truck trips, redirect, merge/split, accounts, photo upload, and the error
  cases (400, 401, 403, 404, 409).
- **Browser testing:** scripted walkthroughs in Chrome (Playwright), including **production mode** (`npm
  start`): alerts, "Needs your decision", priority change, live ETA, decision log, analytics, adding a
  responder, the responder pressing Arrived and Resolved on a phone-sized screen. No console errors.
- **Gemini mode was run live** (2026-11-29) with `gemini-3.5-flash-lite`: one call classified a whole batch.
- **Not tested live:** Bluesky and Telegram, because no Bluesky login or Telegram bot token has been added yet
  (the code follows their official API documentation; both show "Not set up" until the settings are filled).

## 16.2 Known limitations
1. Single server instance: trips, the alert counter, the Nominatim cache and the demo feed progress live in
   memory (the report queue, cursors and batches are in the database).
2. Needs internet for the map, Gemini, OSRM, Nominatim and the social platforms (routing falls back to
   estimates, triage to keyword rules).
3. Real posts about Chennai are rare and usually have no GPS; the demo feed and flood scenario exist for that.
4. The public OSRM server often returns no alternative route, so re-routing then becomes an alert.
5. One unit per incident (supply trucks may serve several incidents, not the other way round).
6. The keyword fallback is basic (always flagged for a human).
7. Reports wait up to one batch window (60 s) before they appear.

## 16.3 Future work (short)
Self-hosted OSRM and tiles (offline), more than one unit per incident, return-to-base, Tamil language
support, an evaluation set to measure AI accuracy, login rate limiting and HTTPS, Docker packaging.
Details: [IMPROVEMENT_SCOPE.md](IMPROVEMENT_SCOPE.md).

---

# Part 17: Viva question bank

Answers are short on purpose. Say them in your own words.

## A. Problem and domain

**1. What problem does your project solve?**
In a disaster, reports arrive faster than people can read them, many are duplicates, and choosing the right
unit is hard. We automate understanding, merging, ranking and unit matching, while a human approves every
dispatch and everything is logged.

**2. Who are the users?**
Commanders (control room), field responders, and admins. Not the general public.

**3. Why Chennai?**
It has well-known urban flood events (2015, and after Cyclone Michaung in 2023), so a flood scenario is
realistic. Locality coordinates are real (OpenStreetMap); people, posts and units are fictional.

**4. How is this different from a normal emergency helpline system?**
Helplines record calls. Our focus is combining *multiple* channels, detecting duplicates, explainable AI
prioritisation, and dispatch suggestions based on real road time and equipment, with a full audit trail.

**5. What is an incident vs a report?**
A report is one message; an incident is one real event. Many reports can belong to one incident.

**6. What does "human in the loop" mean here?**
The AI only recommends; a commander must click Send or choose another unit. Nothing critical happens
automatically.

## B. Architecture

**7. Explain your architecture.**
React frontend ↔ Express backend over REST (actions) and WebSockets (live push); PostgreSQL + PostGIS for
data; Gemini, OSRM and Nominatim as external services. The backend is organised into feature modules (routes +
services) and three agents.

**8. Why both REST and WebSockets?**
REST for request–response actions; WebSockets so the server can push changes to everyone instantly.

**9. What is a monorepo?**
One project folder holding both the frontend and the backend, each with its own libraries, plus root scripts
to run them together.

**10. What is middleware? Name yours.**
Functions that run before the route: helmet, cors, JSON parsing, morgan logging, `requireAuth`,
`requireRole`, and finally the error handler.

**11. What is the routes/service split?**
Routes handle HTTP concerns (role, input validation, response). Services hold the business rules and SQL.
This keeps each file focused and lets services be reused (the social feed reuses the report service).

**12. What happens when you click "Send"?** (Part 11.5) A locked transaction updates the decision, unit and
incident together, then the audit log and live updates.

**13. What is the Vite proxy?**
In development, the browser talks only to port 5173; Vite forwards `/api` and `/socket.io` to the backend
on 4000. This avoids cross-origin problems.

## C. Technology choices ("why X, not Y?")

**14. Why Node/Express and not FastAPI?**
One language (TypeScript) for the whole project, a large ecosystem, and good handling of many live
connections. LangGraph has an official JavaScript version, so the agents stay in the same server.

**15. Why TypeScript and not plain JavaScript?**
Types catch mistakes before running, which matters when the team is new and the data shapes are complex.

**16. Why React?**
The industry standard; component-based; efficiently redraws only what changes, which suits a busy live
dashboard.

**17. Why PostgreSQL and not MongoDB?**
Required by the SRS; our data is relational; we need transactions and PostGIS spatial indexing.

**18. Why PostGIS and not calculating distances in code?**
Calculating in code means checking every row (the "naive loop" the SRS forbids). PostGIS uses a GIST index
to look only at nearby rows, which stays fast as data grows.

**19. Why LangGraph and not CrewAI?**
Explicit, drawable control flow (state, nodes, conditional edges), a clean fallback path, and the same idea
scaled up to the Supervisor Agent, which is itself a LangGraph graph that runs the other agents.

**20. Why Gemini?**
A good free tier, fast "flash" models, and structured output support. The model name is a setting.

**21. Why OSRM?**
Real road travel times on open map data, free, and can be self-hosted later by changing `OSRM_URL`.

**22. Why Leaflet and not Google Maps or Mapbox?**
Free and keyless, using open OpenStreetMap data. Enough for our needs.

**23. Why Socket.IO and not raw WebSockets?**
It adds rooms, automatic reconnection and authentication on connect, which we would otherwise write
ourselves.

**24. Why no ORM (like Prisma)?**
Plain SQL keeps every spatial query (`ST_DWithin`, `<->`) visible and explainable, and ORMs have weak
PostGIS support. Parameterised queries keep it safe.

**25. What is tsx and why no build step on the server?**
tsx runs TypeScript directly, so the server needs no separate compile step, also in production. For
production only the web app is built (`npm run build`), and `npm start` serves it from the same server.

## D. Database

**26. Name your tables and their purpose.** users, resources, incidents, reports, dispatch_decisions,
audit_log, plus the end-term report_batches, crawler_state and unit_stops (+ schema_migrations). See Part 7.

**27. Geography vs geometry?**
Geography measures on a round earth in metres; geometry is flat. We need real metres.

**28. What is SRID 4326?**
The standard GPS coordinate system (WGS 84).

**29. What is a GIST index?**
A tree index that groups nearby shapes into boxes, so spatial searches skip far-away data.

**30. Explain `ST_DWithin` and `<->`.**
`ST_DWithin(a, b, 500)` is true when the two points are within 500 m (dedup). `ORDER BY a <-> b` sorts
nearest first using the index (KNN search for units).

**31. What is a transaction? Where do you use one?**
All-or-nothing changes. Used for dispatch decisions, status changes, creating and merging incidents.

**32. How do you prevent two commanders double-booking a unit?**
`SELECT … FOR UPDATE` locks in one transaction. The second request waits, then sees the decision is already
answered or the unit is no longer available.

**33. Why JSONB for the agent recommendation?**
It is a nested, variable-length snapshot of what the agent saw at that moment. Storing it as-is preserves
the audit record.

**34. What are CHECK constraints for?**
The database itself rejects invalid values (e.g. severity 7, unknown status), even if the code has a bug.

**35. What is a migration? A seed?**
A migration is a versioned schema change applied once; a seed is demo data. `npm run db:reset` does both.

**36. Is your schema normalised?**
Yes, about 3NF, with two deliberate exceptions: a stored report count for speed, and a JSON snapshot for
the audit.

## E. AI and agents

**37. What is an agent in your project?**
A component with a goal, which uses tools to decide and explains its decision: Triage (LLM + rules),
Dispatch (PostGIS + Routing Agent), Routing (OSRM).

**38. Explain the triage graph.**
Three nodes: AI classify → (on failure) rules classify → confidence check, joined by a conditional edge.
Shared state carries the text and results.

**39. What is structured output?**
The LLM must reply in our exact schema (type, severity, confidence, title, reason), validated by zod, so no
free-text parsing is needed.

**40. Why temperature 0?**
For classification we want consistent, repeatable answers, not creativity.

**41. What if the AI hallucinates or is wrong?**
Answers are limited to fixed categories, must include a confidence, low confidence goes to a human, a
commander can correct it, and the AI never dispatches anything.

**42. What if Gemini is down or the free limit is reached?**
The conditional edge falls back to the keyword rules, and those results are flagged "Needs checking". The
system keeps working.

**43. Is this real AI or just if-else rules?**
Both, by design. Gemini (an LLM) reads the text when available; rules are the safety net. Dispatch uses
spatial search, real road data and scoring, which is an explainable decision algorithm, not a black box.

**44. How does the Dispatch Agent choose?** 8 nearest available of the right type (KNN) → prefer those with
the needed equipment → road ETAs for the top 4 → score = minutes + 10 per missing capability + 3 × load
ratio → lowest wins → explanation.

**45. Why not always pick the nearest unit?**
The SRS forbids assuming nearest = best. The nearest unit by straight line may be slow by road or lack the
right equipment.

**46. What is the difference between LangChain and LangGraph?**
LangChain provides building blocks (model wrappers, prompts); LangGraph builds stateful workflows of steps
as a graph. We use LangChain's Gemini wrapper inside a LangGraph graph.

**47. What does the prompt contain?**
The role (Chennai control room triage officer), the eight types, the five severity levels, and rules: use
only the text, pick the most life-threatening problem, understand Indian English, be honest about
confidence.

**48. How would you measure AI quality?**
Label a set of sample reports and compare the AI and the rules against the labels. Also track the
commander's override and correction rate, which the Analytics page already shows.

**49. What is the Supervisor Agent?**
A LangGraph graph that runs Triage → Dispatch → Routing together: it runs the batch (Triage Agent), then
prepares a unit suggestion for every waiting incident, most urgent first (Dispatch Agent, which asks the
Routing Agent), never offering one unit to two incidents (conflicts resolved by urgency), and escalates
uncertain, high-stakes, conflicted or under-equipped cases to the commander ("Needs your decision"). It still
only suggests; the commander clicks Send.

## F. Algorithms

**50. Explain the urgency formula, with an example.** Severity × 15 + type points (max 15) + 2 per extra
report (max 10). Flood, severity 5, 3 reports = 75 + 10 + 4 = 89.

**51. Why those weights?**
Severity matters most; type captures how dangerous the event category is; corroboration shows how real and
large the event is. Simple, explainable, and tunable.

**52. Explain deduplication.**
Same type, within 500 m, last report within 60 minutes → merge into the nearest such incident; type
"other" is never merged.

**53. What if two duplicates arrive at the same instant?**
They land in the same batch and are grouped together (same type within 500 m) before anything is created.
Batches never overlap, so "find duplicate or create" can never race with itself.

**54. Explain the keyword classifier's confidence.**
0.2 with no matches; 0.3 + 0.1 per match, capped at 0.5, so it always stays below the 0.6 review
threshold.

**55. How is the ETA estimated when OSRM fails?**
Straight-line distance (haversine) × 1.4, at 25 km/h, labelled "estimate".

**56. Time complexity of the nearest-unit search?**
With a GIST index, KNN search is roughly logarithmic in the number of rows plus the few results returned,
instead of linear (checking every unit).

## G. Real-time

**57. How do updates reach other screens?**
After each change the service calls `broadcast(event, data)`; Socket.IO sends it to the `control-room` room;
`useLiveData` updates the lists.

**58. What is a Socket.IO room?**
A named group of connections. `control-room` holds commanders and admins; `user:<id>` is one person.

**59. What if a user's connection drops?**
The indicator shows "Reconnecting...", Socket.IO reconnects automatically, and the dashboard reloads all data
to catch up.

**60. Is the socket secured?**
Yes. The JWT is sent on connect, and connections without a valid token are rejected.

## H. Security

**61. How are passwords stored?** As bcrypt hashes.

**62. What is a JWT, and what is inside yours?**
A signed token: header, payload, signature. Ours holds `id, name, role, resourceId` and expires in 12 h.

**63. Authentication vs authorisation?** Who you are (login/JWT) vs what you may do (role checks).

**64. How do you prevent SQL injection?** Parameterised queries only.

**65. What is CORS?**
A browser rule that blocks websites from calling other sites' APIs unless allowed; we allow only our app's
address.

**66. Where are secrets kept?**
In `server/.env`, which is never committed. `.env.example` documents the settings without secrets.

## I. Frontend

**67. What are state, props and effects?**
State is data that redraws a component; props are inputs from the parent; effects run side tasks such as
loading data or listening to events.

**68. How does the dashboard know who is logged in?**
`AuthContext` holds the user; on reload it restores the session with `GET /api/auth/me`.

**69. How are pages protected?**
`RequireRole` in the browser, and the same role checks on the server (the server is the real guard).

**70. How did you make it usable for non-technical users?**
Plain-language labels (never raw codes), colour only where it has meaning, explanations next to every
number, confirmations for irreversible actions, clear error messages, and a layout that works on phones.

## J. Testing, quality, scalability

**71. How did you test?** (Part 16.1.) Type checks, API tests including error cases, and browser
walkthroughs, plus 38 automated tests (`npm test`): 23 unit tests and 15 API tests on a separate test database.

**72. How would it scale to a whole state?**
Self-hosted OSRM, a job queue for triage, a Redis adapter so Socket.IO works across several servers,
database locks instead of in-memory queues, pagination and caching.

**73. What happens with 1,000 reports per minute?**
Reports are queued and processed in batches every 60 seconds, with up to 40 reports per AI call, so 1,000
reports cost about 25 calls per minute instead of 1,000. Grouping and deduplication are indexed. Beyond that
we would move the batch processor to background workers with a job queue.

**74. How would you deploy it?**
Today: `npm run build` and `npm start`, one Node process serves the web app, API and live updates on one
port. For a real deployment: a process manager or Docker, a managed PostgreSQL with PostGIS, HTTPS, and a
self-hosted OSRM.

**75. What are the limitations?** (Part 16.2.)

## K. Ethics and responsibility

**76. Is it safe to let AI influence emergency decisions?**
Only with safeguards: the AI suggests, humans decide, everything is explained and logged, and uncertain
results are flagged.

**77. Data privacy?**
Reports may contain personal data. Access is login-protected and role-based, and only responders' own unit
is visible to them. In production we would add data retention rules and encryption.

**78. Could the AI be biased?**
It could misread certain languages or writing styles. Mitigations: human review, an evaluation set
including Tamil-English text, and tracking corrections.

## L. Team and process

**79. How did you divide the work?**
Following SRS §8: A, ingestion and triage; B, agents and dispatch; C, real-time and frontend (see
LEARNING_GUIDE §3).

**80. What was the hardest part?**
Making the system safe and correct with several things happening at once: deduplication, double-booking
prevention, two incidents wanting the same unit, units moving while commanders act, and keeping every screen
in sync.

**81. What did you learn?**
Full-stack TypeScript, relational and spatial databases, real-time systems, designing AI workflows with
fallbacks, and building explainable, human-in-the-loop systems.

**82. What would you do differently?**
Write automated tests from the start, and set up the AI key earlier: we only found out late that our first
model choice was too slow on the free key (we switched to flash-lite).

---

# Part 18: Glossary

| Term | Meaning |
|---|---|
| **ACID** | Transaction guarantees: Atomic, Consistent, Isolated, Durable |
| **Agent** | A component that uses tools to reach a goal and explains its decision |
| **API** | A set of URLs a program offers for other programs to use |
| **Audit log** | A permanent record of who did what and when |
| **bcrypt** | A password hashing method |
| **Broadcast** | Sending one message to many connected screens |
| **CHECK constraint** | A database rule that rejects invalid values |
| **Component** | A reusable piece of the screen (React) |
| **Conditional edge** | A graph step whose next step is chosen at run time |
| **CORS** | Browser rule about which sites may call an API |
| **Dedup / deduplication** | Merging reports about the same event |
| **Endpoint** | One URL + method of the API |
| **ETA** | Estimated time of arrival |
| **Foreign key** | A column pointing to a row in another table |
| **Geocoding** | Address → coordinates (reverse: coordinates → address) |
| **GIST** | A spatial index structure in PostgreSQL |
| **Hash** | A one-way scramble of data |
| **Hook** | A React function starting with `use` |
| **JSON / JSONB** | A text data format / PostgreSQL's binary JSON column |
| **JWT** | A signed login token |
| **KNN** | k-nearest-neighbours, "the closest k items" |
| **LLM** | Large language model (e.g. Gemini) |
| **Middleware** | A function that runs before the route handler |
| **Migration** | A versioned database structure change |
| **Monorepo** | One folder holding several related projects |
| **ORM** | A library that hides SQL behind objects (we do not use one) |
| **OSRM** | Open Source Routing Machine (road routes) |
| **Polling** | Asking again and again for changes (we avoid it) |
| **PostGIS** | Geographic extension for PostgreSQL |
| **Prompt** | Instructions given to an LLM |
| **Props** | Inputs passed to a React component |
| **Proxy** | Something that forwards requests (Vite → backend) |
| **Race condition** | A bug caused by two actions happening at the same time |
| **Batch** | A group of reports collected for a short time (60 s) and processed together |
| **Crawler** | A background service that reads posts from social platforms and queues them |
| **Cursor** | A saved marker of where a crawler stopped reading, so the next read asks only for newer posts |
| **Long polling** | A request the server holds open until new data arrives (used for Telegram) |
| **Escalation** | Marking a suggestion "Needs your decision" because a human must look carefully |
| **App password** | A separate password for one app (Bluesky), so the main password is never stored |
| **Content security policy** | A header telling the browser which sources a page may load files from |
| **REST** | A style of API using URLs and HTTP methods |
| **Room** | A Socket.IO group of connections |
| **Row lock** | Making other requests wait while a row is being changed |
| **Schema** | The structure of the database (tables, columns, rules) |
| **Seed** | Demo data loaded into the database |
| **SRID 4326** | The standard GPS coordinate system |
| **SRS** | Software Requirements Specification (our requirements document) |
| **State** | Data that, when changed, redraws the screen; also the shared data in a LangGraph graph |
| **Structured output** | Forcing an LLM to answer in a fixed data shape |
| **Temperature** | How random an LLM's answers are (0 = most predictable) |
| **Transaction** | A group of database changes that all succeed or all fail |
| **Triage** | Sorting reports by type and seriousness |
| **TypeScript** | JavaScript with types |
| **Urgency score** | Our 0–100 priority number |
| **Validation** | Checking that input data is correct |
| **WebSocket** | A permanent two-way browser–server connection |
| **zod** | Library for describing and checking data shapes |

---

# Part 19: End-term features in depth

This part explains everything added for the end-term, in the order a report meets it.

## 19.1 The social media crawler (`modules/feeds/crawler.ts`, `sources/*.ts`)

**What it is:** a background service that reads real posts and puts them in the report queue. It never
classifies or geocodes (that is the batch's job), so each poll is cheap and fast.

**The sources (checked against each platform's official documentation, November 2026):**

| Source | How it reads | Login needed? | Cursor (where it stopped) |
|---|---|---|---|
| **Mastodon** | `GET /api/v1/timelines/tag/{tag}?limit=40&min_id=<last id>` for each hashtag in `MASTODON_TAGS` | No (public hashtag timelines; limit 300 requests per 5 min per IP) | the newest post id per hashtag |
| **Bluesky** | `com.atproto.server.createSession` once (handle + app password), then `app.bsky.feed.searchPosts?q=...&sort=latest&since=<time>` | **Yes**: search without a login returns 403 | the newest `indexedAt` per query |
| **Telegram** | The control room's bot reads messages with **long polling**: `getUpdates?offset=...&timeout=50` | A bot token from @BotFather | the next update id (`offset`) |
| **Weather alerts** | Open-Meteo hourly rain and wind gusts for 8 Chennai localities in **one** request | No (non-commercial: under 600 calls/min, 10,000/day) | none needed (one alert per place, kind and hour) |

**How it avoids wasted work ("optimised"):**
- **Cursors** in the `crawler_state` table: each poll asks only for posts newer than the last one seen, even
  after a server restart.
- **Age filter**: posts older than `CRAWL_MAX_AGE_MINUTES` (60) are dropped before saving. (The first time,
  Mastodon returned 125 posts on our hashtags, all older than an hour, so none were used.)
- **No duplicates**: `UNIQUE (platform, external_id)` on `reports`; the same post seen under two hashtags or
  twice is ignored by the database itself (`ON CONFLICT DO NOTHING`).
- **No overlapping polls**: the next poll is scheduled only when the last one has finished.
- **Backoff**: after an error it waits 2×, 4×, 8×... longer (up to 10 minutes); on Mastodon's rate limit it
  waits until the limit resets (`X-RateLimit-Reset`).
- **Long polling** for Telegram: Telegram holds the request open until a message arrives, so messages come in
  at once without constant requests and without needing a public web address.

**Telegram details:** `/start` gets a short instruction. A location sent after the text is added to that
sender's last report (and re-queues it if it was waiting for a location); a location sent before the text is
kept for 10 minutes. Photos are downloaded with `getFile` (limit 20 MB) and attached. The bot replies
"Thank you. Your report has reached the control room."

**The switch:** off when the server starts; a commander or admin turns **Social media monitoring** on or off
on the dashboard (audited). Each source shows Watching / Problem / Not set up, with the setting to fill in.

**The demo feed and flood scenario** stay as sources: real posts about Chennai are rare (3 posts in 6 weeks
on mastodon.social's #ChennaiRains) and usually have no GPS, so a demo needs them.

## 19.2 Batch processing (`modules/batches/`)

Explained step by step in Part 8.2. The points to remember:
- **Every** source only queues; the batch clock processes the whole queue every 60 seconds.
- **One AI call per batch** (up to 40 reports per call). Measured: a 36-report burst → 1 call.
- Batches never overlap; failed batches put their reports back; the server recovers unfinished reports at
  startup.
- The "Log a report" form also waits for the batch. Its page counts down ("in about 34 seconds") and then
  shows the result, which arrives live (`report:updated`).

## 19.3 "Needs a location"

Relevant reports whose place cannot be found are not dropped (the SRS says not to silently guess). They appear
in the **Needs a location** list on the dashboard with the agent's guess of type and severity. A commander
clicks **Set location**, clicks the spot on the map and saves: the report goes back into the queue and is
processed with the next batch (so it is deduplicated like any other). **Dismiss report** marks it as needing
no action. Both are audited.

## 19.4 The Supervisor Agent (`agents/supervisor/supervisorGraph.ts`)

```
           START
   (batch) /     \ (re-check)
 [process_batch]   │                  Triage Agent (classify, locate, group, merge)
        └──▶ [pick_waiting] ◀──┘      incidents waiting for a unit, most urgent first
                  │
          [recommend_units]           Dispatch Agent (+ Routing Agent): one unit per incident
                  │
             [escalate]               alerts for what needs the commander
                  │
                 END
```

- **When it runs:** after every batch (as part of the batch clock), and as a **re-check** whenever a unit is
  sent, freed or redirected, or an incident is split.
- **Conflict resolution:** going down the queue by urgency, each suggested unit is **reserved**; a less urgent
  incident is never offered it. If the reserved unit would have been the best choice, the reason says so.
  A still-valid suggestion is kept as it is (no extra routing calls). It prepares at most
  `SUPERVISOR_MAX_RECOMMENDATIONS` (15) per run.
- **Escalation policy:** a suggestion is marked **Needs your decision** when the classification is uncertain,
  lives are at risk (severity 4–5), the best unit is kept for a more urgent incident, or the suggested unit
  lacks equipment. These are shown in the queue and the panel, and pushed as alerts.
- **Still human in the loop:** it only suggests. Every unit still needs the commander's click.

## 19.5 Vehicle simulation (`modules/simulation/vehicleSim.ts`)

When a unit is sent, it follows its OSRM road path on every map, `SIM_SPEED_FACTOR` (10) times faster than
real time. Every second, all moving units' positions are saved in **one** SQL statement and pushed as
`unit:moved` (with the remaining distance and the real-world time left, e.g. "About 8 min away"). When the
unit reaches the incident it stops, the History records it, and the control room and crew get an alert; a
**person confirms arrival** ("Mark as arrived" or the responder's "Arrived"). After a server restart, units
on their way continue from their last saved position.

## 19.6 Live re-routing and redirect (SRS 4.6)

**Road blocked:** when a batch creates or updates a "Road blocked" incident, every moving unit whose road
ahead passes within `REROUTE_CLEARANCE_METERS` (200 m) is checked. OSRM **cannot avoid a given point** (its
only "avoid" option is road classes such as motorways), so we ask for up to **3 alternative routes** and take
the fastest one that keeps 200 m from every blockage (`agents/routing/rerouting.ts`). Blockages at the start
or destination are ignored, because no route can avoid them. If no alternative keeps clear (the public OSRM
server often returns only one route), the commander is alerted: *"... passes a reported road blockage and no
clear alternative was found. Consider redirecting it."*

**Higher-priority interrupt:** on a waiting incident, **Redirect a unit that is on its way elsewhere** sends a
moving unit here instead; its first incident goes back to the queue (and the Supervisor prepares a new
suggestion for it).

## 19.7 Multi-stop truck trips (`dispatch.service.ts → addTripStop`)

On a waiting **food / water shortage**, **Add to a supply truck's trip** adds it as an extra stop for a
truck already on a food / water trip. The truck finishes its current stop first; the later stops are put in
the best order with OSRM's **trip** service (`roundtrip=true&source=first`, because OSRM only supports an
open-ended trip when it may end at the last point; we ignore the way back). The stops are stored in
`unit_stops`. When a stop is resolved, the truck drives on to the next one instead of becoming free; after
the last stop it is available again. The incident panel shows "stop 2 of 3"; the responder sees the list.

## 19.8 The responder's phone (`client/src/pages/ResponderPage.tsx`)

The responder sees their unit; when it has a task: the incident (severity, type, title, address), the steps
**On the way → On scene → Resolved**, the live ETA, a map with the route and the moving unit, the trip's
stops, and what people reported (with photos). Big buttons: **Arrived**, then **Resolved** (with a
confirmation). The server only lets a responder change their **own** unit's current incident, and
"Resolved" only after "Arrived". New tasks, next stops and new routes arrive live.

## 19.9 Alerts (SRS 4.11, `modules/notifications/notify.ts`, `client/src/components/Notifications.tsx`)

| Alert | Who gets it | Level |
|---|---|---|
| New critical/severe incident (or one that just became severe) | Control room | urgent |
| Needs your decision (Supervisor escalation) | Control room | urgent (lives at risk) or warning |
| Unit has reached the incident | Control room and crew | info |
| Route passes a road blockage / unit re-routed | Control room (and crew for a new route) | warning / info |
| New task, extra stop, redirected | The unit's responder | urgent |

The newest urgent alert shows as a plain banner under the top bar until dismissed; **Alerts** lists the last
30. Clicking one opens its incident (`/?incident=12`). Alerts are not stored; the audit log keeps the facts.

## 19.10 Urgency aging, re-prioritisation, merge and split (SRS 4.3)

- **Aging:** every minute, incidents still waiting for a unit get `URGENCY_AGING_POINTS` (2) per
  `URGENCY_AGING_EVERY_MINUTES` (10) waited, up to `URGENCY_AGING_MAX` (20). The explanation says *"waiting for
  a unit adds 8 pts"*. It stops once a unit is sent.
- **Change priority:** −30 to +30 points with a reason, shown in the explanation and audited.
- **Merge:** "Same event as another incident?": the reports move to the chosen incident (nearest first in the
  list), its count and severity update, and this incident is closed with a note. Only possible while no unit
  is assigned to it.
- **Split:** "Some reports are a different event?": tick reports and move them to a new incident with the
  same classification, marked for checking. At least one report must stay.

## 19.11 Photos (SRS 4.1, 7)

The form uploads the photo first (`POST /api/uploads`, multer, JPG/PNG/WebP up to `UPLOAD_MAX_MB` 5 MB, random
32-character name in `server/uploads`), then sends the report with the photo's address. Telegram photos are
downloaded by the bot. Photos are shown in the incident's reports and on the responder's phone.

## 19.12 Decision log, analytics and user accounts

- **Decision log** (`/decisions`): the audit trail, newest first, filtered by who (agents, people, system),
  area (sending units, Supervisor, incidents, reports, batches, unit movement, ...) and text, 50 at a time.
- **Analytics** (`/analytics`, last 24 h / 7 days / 30 days / everything): incidents, average and median time
  to send a unit, time on the job, time to resolve; how often suggestions were accepted (Supervisor vs on
  request) and recent override reasons; who classified incidents and how often commanders corrected them;
  batches and AI calls; figures by incident type; how busy each unit was (time on jobs as a share of the
  period); response time per incident; where reports came from. Plain tables with simple bars.
- **Users** (`/users`, admin): add accounts, change roles, link a responder to their unit, set a new password,
  switch an account off or on. An admin cannot switch off or demote themselves.

## 19.13 Automated tests and production mode

- `npm test` runs 38 tests (Part 16.1) with Node's built-in runner (`node --import tsx --test`). The API tests
  create and reset a separate `drrc_test` database, so the demo data is never touched.
- `npm run build` + `npm start`: one Node process on port 4000 serves the built web app, the API and live
  updates. Pages are loaded on first use, so the largest download fell from about 503 kB to 315 kB.
  A content security policy allows only our own files plus OpenStreetMap tiles.

## 19.14 End-term viva questions

**E1. Why process reports in batches instead of one by one?**
One AI call per batch instead of one per report (our free quota ran out after a handful of calls), the AI
sees related reports together, and a burst about one event is grouped in one step. The price is a delay of
at most 60 seconds.

**E2. What if Gemini is slow or down during a batch?**
The call has a 90-second limit. Unanswered reports are classified with keyword rules, marked "Needs
checking", and the batch summary says the AI failed. Nothing is lost.

**E3. How does the crawler avoid reading the same post twice?**
Cursors (only newer posts are requested) and a unique key on (platform, post id) in the database.

**E4. Why does Bluesky need a login but Mastodon not?**
Mastodon instances may serve public hashtag timelines without a token (mastodon.social does); Bluesky's
public server refuses unauthenticated search (we saw HTTP 403), so we log in with an app password.

**E5. Why long polling for Telegram instead of a webhook?**
A webhook needs a public HTTPS address; long polling works from a laptop, and messages still arrive at once.

**E6. A post says "help, we are trapped" but no place. What happens?**
The AI marks it relevant but finds no place; it goes to "Needs a location". A commander pins it on the map
(or the sender shares their location on Telegram) and it is processed with the next batch.

**E7. What does the Supervisor do that the Dispatch Agent does not?**
It coordinates: it runs the batch, works through all waiting incidents by urgency, makes sure no unit is
offered twice, keeps valid suggestions, and applies the escalation policy. The Dispatch Agent handles one
incident at a time.

**E8. How is a unit conflict resolved?**
By urgency: the more urgent incident keeps the unit; the other gets the next best, and its reason says the
best unit was kept for incident #N. Both are visible to the commander, who can still override.

**E9. Why does the simulation not mark units "on scene" by itself?**
A person must confirm (team decision): a GPS point reaching a spot does not prove the crew is working there.

**E10. OSRM cannot avoid a point. How do you re-route?**
We ask for alternative routes and keep the fastest that stays 200 m from every blockage; if none does, the
commander is alerted and can redirect the unit.

**E11. How is the stop order of a truck trip decided?**
OSRM's trip service (a travelling-salesman approximation) from the truck's current stop; the current stop is
always finished first.

**E12. How do you know the tests do not damage the demo data?**
They create and reset their own database, `drrc_test`, and run with the AI and internet services pointed to
nowhere, so results are repeatable.
