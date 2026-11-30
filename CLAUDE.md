# CLAUDE.md: Disaster Response Resource Coordinator (DRRC)

> **Read this first in every new session. Update it at the end of every session** (status, decisions, new commands).
> Last updated: **2026-11-30**. Phase: **end-term code complete** (PR #1 merged + finished); API tests still to run against a working PostGIS database.
>
> **Project location:** `D:\Code\Web Dev\Projects\disaster-response-coordinator`, a **Git repo** (`origin` = github.com/Yakash-Goyal/disaster-response-coordinator, branch `master`).
> Older copies (`D:\Minor Project`, `D:\Disaster Response Resource Coordinator\...`) are not the working copy.

B.Tech 7th-sem graded minor project (team of 3, new to the stack). Built from the SRS PDF in the repo root
(`disaster response resource coordinator.pdf`, 6 pages, **image-only**: render pages with pymupdf to read it).
Full task list: **[TODO.md](TODO.md)** (50 tasks, MID/END split). Docs live in `docs/`.

---

## 0. Ground rules from the user (non-negotiable)

- **Ask, don't assume.** Use AskUserQuestion for any real choice (tech, scope, data). No hallucinated APIs or model names: verify against `node_modules` / official docs first.
- **UI must look human-made**: calm, plain, non-tech friendly. **No** AI-style animations, glow, gradients, "hacker" graphs. Plain-language labels ("Send AMB-04", "Needs checking"), never raw codes.
- **Keep it explainable** for 4th-year students: simple code, comments that explain *why*, plain SQL.
- **Git:** the working folder is a Git repo shared with teammates (Vipul Goel pushes PRs). Commit with clear messages; push only when the user asks.
- **Gemini key:** the user added `GEMINI_API_KEY` (by 2026-10-05). The AI path works live (e.g. "Classified by the AI triage agent · 95% sure"), but the **free-tier quota runs out after a handful of calls** (429 Too Many Requests); the keyword fallback then takes over as designed. Calls that time out make a report take ~12–15 s. Possible fixes (ask first): try `gemini-3.5-flash-lite`, enable billing, or move triage to a background queue.

---

## 1. Tech stack (decided with the user; don't change without asking)

| Layer | Choice |
|---|---|
| Frontend | React 19 + **TypeScript** (Vite 8), React Router 7, Leaflet 1.9 + react-leaflet 5, OpenStreetMap tiles |
| Backend | Node 24 + **Express 5** + TypeScript 6 (run via `tsx`, no build step) |
| Agents | **LangGraph.js** (`@langchain/langgraph` 1.x) in the same Express process, **Gemini** via `@langchain/google-genai` (default `gemini-3.5-flash`) |
| DB | **PostgreSQL + PostGIS 3** (this laptop: **PostgreSQL 18** at `D:\Applications\PostgreSQL`, password set by the user, db `drrc`), plain SQL via `pg` |
| Real-time | **Socket.IO** 4 (JWT on handshake) |
| Routing | **OSRM** public server `router.project-osrm.org` (self-host = change `OSRM_URL`) |
| Geocoding | Nominatim (server-side proxy, throttled to 1 req/1.1 s, cached) |
| Auth | JWT + bcryptjs; roles `commander` / `responder` / `admin` |
| Validation | zod 4 (env + every request body) |
| Weather feed (END) | Open-Meteo (chosen, not built) |
| Demo city | **Chennai** (coords in `server/src/data/chennaiPlaces.ts`, verified via Nominatim) |

---

## 2. Architecture (one-screen version)

```
Report sources ─▶ ingestReport() ─▶ Triage Agent (LangGraph: AI → rules fallback → confidence check)
 (form, mock social feed)             │
                                      ▼ dedup: same type + ST_DWithin 500 m + 60 min  (serialised queue)
                               incidents (merge or create) ── urgency score 0-100 + reason
                                      │
 Commander ◀── Socket.IO push ────────┤
    │ "Find the best unit"            ▼
    └──────────▶ Dispatch Agent: PostGIS KNN (<->) → capability/load → Routing Agent (OSRM table) → rank + rationale
                       │ stored as PENDING dispatch_decision
    accept / override ─▶ decide(): one transaction, FOR UPDATE locks → unit en_route, incident dispatched
                       → audit_log + broadcast + task:assigned to responder
    Mark arrived → on_scene (unit moves to incident) · Mark resolved / close → units freed
```

- REST for loading/actions, **Socket.IO pushes every change** (`incident:updated`, `resource:updated`, `decision:updated`, `feed:status`, `task:assigned`). Rooms: `control-room` (commander+admin), `user:<id>`.
- **Human in the loop**: agents only recommend; nothing dispatches without a commander click.
- **Everything audited**: every agent decision and human action → `audit_log` (shown as incident History).
- Dev: Vite :5173 proxies `/api` + `/socket.io` → Express :4000.
- Deep dive: `docs/ARCHITECTURE.md`. Endpoints: `docs/API.md`.

### Key files
| Concern | File |
|---|---|
| Domain enums (mirror DB CHECKs) | `server/src/domain.ts` |
| Schema | `server/src/db/migrations/001_init.sql` |
| Env validation | `server/src/config/env.ts` |
| Report pipeline + dedup | `server/src/modules/reports/reports.service.ts` |
| Triage graph / AI / rules / score | `server/src/agents/triage/{triageGraph,llmClassifier,ruleClassifier,urgency}.ts` |
| Dispatch agent + unit requirements | `server/src/agents/dispatch/{dispatchAgent,requirements}.ts` |
| OSRM client | `server/src/agents/routing/routingAgent.ts` |
| Accept / override | `server/src/modules/dispatch/dispatch.service.ts` |
| Incident lifecycle / review | `server/src/modules/incidents/incidents.service.ts` |
| Seed data (33 resources, 6 users) | `server/src/db/seed.ts`; posts in `server/src/data/socialPosts.ts` |
| Live data on client | `client/src/hooks/{SocketContext.tsx,useLiveData.ts}` |
| Dashboard | `client/src/pages/DashboardPage.tsx` → `components/{IncidentList,MapView,IncidentPanel,DispatchSection,ClassificationReview,ResourcePanel}.tsx` |
| Labels (no raw codes in UI) | `client/src/lib/labels.ts` |
| Design tokens | `client/src/styles/global.css` |

---

## 3. Status update

### ✅ Done and verified (mid-term: TODO tasks 1–8, 10, 12–17, 21, 22, 24, 27–29, 33–36, 45, 46, 49-core)
- PostgreSQL 17 + PostGIS installed; migration runner; schema with GIST indexes; Chennai seed.
- JWT login, role guards (server `requireRole` + client `RequireRole`), demo accounts.
- Manual report form (address search + map pin + reverse geocode).
- Mock social feed: 26 posts, start / pause / reset / replay, clusters that exercise dedup.
- Triage Agent: LangGraph 3-node graph; Gemini structured output; keyword fallback (confidence ≤ 0.5, always "Needs checking"); urgency score with explanation.
- Dedup via `ST_DWithin` + KNN, serialised through an in-memory queue; `other` type never merged.
- Commander confirm/correct classification.
- Incident queue live-sorted by urgency; filters.
- Resource CRUD + retire/restore (admin); status locked while assigned; shelters can't be dispatched.
- Dispatch Agent with OSRM table ETAs (labelled estimate fallback), ranking, plain-language rationale.
- Accept / override with reason, all in one transaction.
- Lifecycle: arrived, resolved, "close without unit" for false alarms.
- Audit trail and incident History; live map with route polyline; resource status panel.
- Admin read-only dashboard; responder sees only own unit (basic page).
- `npm run ai:check` key tester.
- Docs: README (setup + 8-min demo script), **USER_GUIDE (non-technical: GitHub setup + every screen for all 3 roles + messages/FAQ)**, **PROJECT_EXPLAINED (from-zero explanation: problem, story walkthrough, stack why/how, DB, algorithms with worked examples, every file's input/output/connections, call chains, SRS coverage, 82-question viva bank, glossary)**, **VIVA_NOTES (.md/.docx/.pdf, mid-term viva prep dated Oct 6)**, ARCHITECTURE, API, LEARNING_GUIDE (viva Q&A), IMPROVEMENT_SCOPE.
- Verified: server `tsc` clean, client build clean, API tests of all flows + permission/conflict cases, Playwright browser walkthroughs (desktop, phone, two sessions live), 0 console errors.

### 🚧 End-term work (started 2026-11-29): decisions made with the user
- **Done + verified:** TODO 51 social media crawler (`server/src/modules/feeds/crawler.ts` + `sources/{mastodon,bluesky,telegram}.ts`) and TODO 52 batch processing (`server/src/modules/batches/*`, migration `002_batches_and_crawler.sql`). Every source only `queueReport()`s; the batch clock (`BATCH_WINDOW_SECONDS=60`) processes the whole queue: reposts skipped → ONE Gemini call per batch (`classifyBatchWithAi`, chunks of 40; rules fallback) → location (source GPS / AI place name via Nominatim `bounded=1` / Chennai locality list in `agents/triage/locator.ts`) → group same type within 500 m → merge/create → audit + push. The form also queues (page shows countdown then result). Unlocatable relevant posts → "Needs a location" list (commander pins → re-queued; or dismisses).
- Sources: Mastodon public tag timeline (verified no key, 300 req/5 min), Bluesky search needs login (verified 403 without; uses createSession/refreshSession, untested live: user has no credentials yet), Telegram long polling getUpdates (untested live: no bot token yet). Demo feed kept (queues too). Crawler off at boot, dashboard switch (commander/admin). Posts older than `CRAWL_MAX_AGE_MINUTES=60` dropped. Unique `(platform, external_id)`; cursors in `crawler_state`.
- **Gemini:** `gemini-3.5-flash` took 55–87 s per call on the user's key (2026-11-29) → user chose `GEMINI_MODEL=gemini-3.5-flash-lite` (~2–4 s) + batch AI timeout 90 s.
- **Decisions for the rest:** Supervisor auto-recommends units for waiting incidents after each batch (conflicts → more urgent incident keeps the unit; escalation flags); vehicle simulation moves units along the OSRM path but a **person confirms arrival**; multi-stop only for supply trucks serving several food/water incidents (OSRM trip); re-routing = OSRM alternatives (up to 3) avoiding reported blockages by 200 m, else alert commander (OSRM cannot avoid points: verified); commander can redirect a moving unit; tests = `node:test` via `node --import tsx --test` (verified works); deploy = Express serves the built client (`npm run build` + `npm start`); analytics = tables + CSS bars (no chart lib); images = `server/uploads` + multer, form + Telegram photos (getFile verified).

### ✅ End-term code complete (PR #1 by Vipul Goel, merged and finished 2026-11-30)
All TODO END tasks have code: crawler (Mastodon, Bluesky, Telegram, Open-Meteo weather) + batch processing, Supervisor
Agent (`agents/supervisor/supervisorGraph.ts`: batch → pick waiting → recommend with unit reservation → escalate),
responder mobile view (`/api/responder/*`), vehicle simulation + re-routing (`modules/simulation/vehicleSim.ts`,
`agents/routing/rerouting.ts`), multi-stop truck trips (`unit_stops`), notifications, analytics page, decision log
page, user management, photo upload, urgency aging (every 60 s), re-prioritise, merge/split, one-click flood scenario,
production mode (`npm run build` + `npm start`), tests (`npm test`: `test/logic`, `test/grouping`, `test/api`).
Migrations `002_batches_and_crawler.sql`, `003_end_term.sql`. Internal events between modules: `server/src/events.ts`.

**Fixed after the merge (2026-11-30):**
- `server/.gitignore` + root `.gitignore` ignored every folder named `uploads`, so `src/modules/uploads/uploads.routes.ts`
  was never committed and the server could not start. Rules are now `/uploads` and `/server/uploads/`; the route was
  rebuilt from `docs/API.md` (multer memory storage, JPG/PNG/WebP checked by magic bytes, `saveUpload()`).
- Batch processing: a group's reports are marked `processed` in the same transaction as their incident merge/create
  (`linkReports()`), so a batch that fails half-way never re-merges (double-counts) reports.
- `requireAuth` and the Socket.IO handshake re-read the account (active, role, unit) from `users` on every request;
  switching an account off or changing its role disconnects its live connections (`disconnectUser()`).
- Restored `docs/VIVA_NOTES.{md,docx,pdf}` (deleted by the PR by mistake).

**Still to verify:** `npm test` (the API tests need PostGIS; logic tests pass: 23/23), a browser walkthrough,
`npm run ai:check` with `gemini-3.5-flash-lite`. Bluesky and Telegram were never run live (no credentials / bot token).

- **Known limits**: single-instance in-memory state (feed progress, geocode cache, Supervisor chain); needs internet;
  public OSRM server; Telegram bot accepts messages from anyone (relevance filter, no rate limit). See `docs/IMPROVEMENT_SCOPE.md`.

---

## 4. Conventions & patterns (follow these)

**Backend**
- Feature module = `modules/<feature>/<feature>.routes.ts` (role check + `validate(zodSchema, data)` + call service) and `<feature>.service.ts` (rules + SQL + `logAudit` + `broadcast`/`publish*`).
- Agents live in `server/src/agents/`, are called by services, and **always return a human-readable reason**.
- Plain parameterised SQL (`$1…`). Locations are `GEOGRAPHY(POINT,4326)`; build with `ST_MakePoint(lng, lat)` (**lng first**); read with `ST_Y/ST_X(::geometry)` aliased `lat`/`lng`. SQL aliases are camelCase (`AS "reportCount"`).
- Multi-row changes go in `withTransaction`; concurrency-sensitive rows are locked with `SELECT … FOR UPDATE` **before** reading.
- Errors: throw `badRequest / forbidden / notFound / conflict` from `utils/httpError.ts`. Express 5 forwards async errors, so no try/catch in routes.
- Allowed values live in `domain.ts` **and** DB `CHECK` constraints; keep both in sync. New schema change = new numbered file in `db/migrations/` (never edit `001_init.sql` once shared).
- After any state change: `logAudit(...)` + broadcast the updated entity. Human audit summaries start with a verb, without the actor's name (UI shows the actor).
- Imports have no `.js` extensions (`module: preserve`, `moduleResolution: bundler`, run by `tsx`).

**Frontend**
- Data: `api.get/post/put` from `api/client.ts` (adds the JWT, turns errors into `ApiError` with the server message). Live updates through `useLiveData` / `useSocket`; never poll.
- One CSS file per component/page plus `styles/global.css` tokens; no inline styles except map sizing; no UI library, no animations.
- Every visible enum goes through `lib/labels.ts`. Permission-dependent buttons check `user.role` (commander acts; admin is read-only on the dashboard).
- Components keyed by entity id to reset local state (e.g. `<IncidentPanel key={selectedId}>`).
- `verbatimModuleSyntax` is on, so use `import type` for types. Lint is `oxlint`; the remaining warnings (context files, fetch-in-effect) are accepted.

---

## 5. Commands (run from the project folder, `D:\Disaster Response Resource Coordinator\disaster-response-coordinator`, unless noted)

**Fresh download / new folder checklist:** Git never brings `node_modules` or `server/.env`. Run `npm run setup`
(plain `npm install` at the root is NOT enough: `npm run dev` then fails with `'tsx' / 'vite' is not recognized`)
and create `server/.env` (copy `.env.example`, or an existing `.env`).

```bash
npm run setup        # install root + server + client packages
npm run db:reset     # DROP + migrate + seed Chennai demo data (do before every demo)
npm run db:migrate   # apply new migrations only
npm run db:seed      # wipe data + reseed (keeps schema)
npm run dev          # server :4000 (tsx watch) + client :5173 (Vite) together
npm run ai:check     # test GEMINI_API_KEY with one sample report
npm run typecheck    # server tsc --noEmit + client tsc -b && vite build
```
- Per part: `cd server && npm run dev | npm start | npm run typecheck`; `cd client && npm run dev | npm run build | npm run lint`.
- After a client build, delete `client/dist` (not kept in the repo).
- psql (this laptop): `& "D:\Applications\PostgreSQL\bin\psql.exe" -U postgres -h localhost -d drrc` (password: the one in `server/.env`).
- Config: `server/.env` (copy of `.env.example`; JWT secret already generated). Keys: `DATABASE_URL, JWT_SECRET, GEMINI_API_KEY, GEMINI_MODEL, OSRM_URL, NOMINATIM_URL, DEDUP_RADIUS_METERS=500, DEDUP_WINDOW_MINUTES=60, TRIAGE_REVIEW_THRESHOLD=0.6, SOCIAL_FEED_INTERVAL_SECONDS=5`.
- Demo logins: `commander@drrc.local / Commander@123`, `admin@drrc.local / Admin@123`, `responder1..4@drrc.local / Responder@123` (linked to AMB-01, FIRE-01, BOAT-01, TRK-01).
- UI testing used `playwright-core` with the installed Chrome (`channel: 'chrome'`), installed in the session scratchpad, not in the project.

---

## 6. Session log
- **2026-10-04**: Read SRS; agreed stack with the user; wrote TODO.md; installed PostgreSQL + PostGIS; built and verified the full mid-term half plus docs; added `ai:check`; created this file. Next: user adds Gemini key → run `npm run ai:check`, then start end-term with the Supervisor Agent (tasks 30–32).
- **2026-10-05**: Wrote `docs/USER_GUIDE.md` (plain-language guide: setup from GitHub/ZIP, every screen and button for Commander/Admin/Responder, all user-facing messages, FAQ); linked from README. **Rule: whenever UI text or a feature changes, update USER_GUIDE.md too** (it quotes button labels and messages verbatim). Gemini key still not added.
- **2026-10-05**: User asked for a share-zip script (`scripts/make-share-zip.ps1`, `npm run share`); then asked to **revert it completely**: script, `share/` folder, package.json script and .gitignore lines all removed. Don't recreate unless asked. (Note: the project without node_modules is ~2 MB; the user's 65 GB zip must have included something outside this folder. Worth mentioning if zipping comes up again.)
- **2026-10-05**: Wrote `docs/PROJECT_EXPLAINED.md` (team has zero stack knowledge; covers everything an examiner may ask). **Rule: when code numbers or flows change (weights, limits, files, endpoints), update PROJECT_EXPLAINED.md too**, because it quotes constants and file roles exactly.
- **2026-10-05**: Produced the **mid-term report** `Mid-Term Report - Disaster Response Resource Coordinator.docx` (in the old folder `D:\Minor Project`, 29 pages, UIET format from `Mid-term report format.pdf`, also only there). Title page: "Mid-Term Minor Project Report", B.E. [CSE], **7th Semester [CS 756]** (user's exact text), team Shipra Goyal (UE233092), Yakash Goyal (UE233116), Vipul Goel (UE233113), guide Mr. Rohit Kumar (Assistant Professor, UIET). Contents: abstract, TOC, intro, spec & design (7 diagrams), progress with 12 screenshots, a measured demo run, tests, proof images, future plan with Gantt (weeks 7–12, proposed), 18 references. **Measured results** (full feed + 5 calls): 31 reports → 23 incidents (8 merged); 9 AI- / 14 rule-classified (quota hit); 23/23 OSRM recommendations; 11/23 (48%) best unit ≠ straight-line nearest; road ≈ 1.73× straight line (n=18); recommend median 263 ms; accept 15–36 ms; live update ≤ 2 ms after action. The generator (python-docx + Mermaid + matplotlib + Word COM for TOC) lived in the session scratchpad and is **not saved in the repo**. Rebuilding means regenerating it; the .docx can also be edited directly in Word. DB was reset to clean demo data afterwards.
- **2026-10-06**: Q&A only, no code changes. Explained how real social feeds could replace the mock: channel adapters → `ingestReport()`, with filtering, AI relevance and location steps. Facts checked: X's free tier closed Feb 2026 (pay-per-use, about $0.005 per read); Bluesky Jetstream is free and needs no key; Reddit needs manual approval (2–4 weeks); WhatsApp Cloud API needs a public HTTPS webhook. Suggested for end-term if wanted: keep the replay mock, add a Telegram bot (free, exact shared location), and optionally Bluesky. Nothing decided yet.
- **2026-11-29**: Project now lives in `D:\Disaster Response Resource Coordinator\disaster-response-coordinator` (Git download; code identical to `D:\Minor Project` apart from CRLF). Problem: `npm run dev` failed with `'tsx'/'vite' is not recognized` because only root packages were installed, and `server/.env` was missing. Fix: `npm run setup`, copied `server/.env` from `D:\Minor Project` (same DB password `postgres`, JWT secret, Gemini key). Also copied `docs/PROJECT_EXPLAINED.md` + README link and merged the newer CLAUDE.md notes from the old folder. Verified: typecheck + client build clean; `npm run dev` starts (server reports AI mode); through the Vite proxy: health, commander login, 15 active incidents, 32 resources, authenticated WebSocket connects and a bad token is rejected. DB state found: PG 17.11 service, PostGIS 3.6.2, `drrc` migrated (001_init.sql), not reset this session. `npm install` reported audit warnings (root 2 critical, server 1 moderate + 2 high, client 1 high); **not fixed, ask before running `npm audit fix`**. (VIVA_NOTES.md's checklist mentions a PG 18 at `D:\Applications\PostgreSQL`; that path doesn't exist on this machine.)
- **2026-11-30** (Yakash's laptop, `D:\Code\Web Dev\Projects\disaster-response-coordinator`): Vipul built the end-term with Claude Code on his machine (session stopped before docs/bookkeeping) and pushed it as PR #1 (one commit, 107 files). Merged it into local `master` (fast-forward), then: rebuilt the missing `uploads.routes.ts` and fixed both `.gitignore` files; made batch merges mark reports processed in the same transaction; re-read the account in `requireAuth` + socket handshake and disconnect switched-off / re-roled users; restored the VIVA_NOTES files; added API tests (old token refused after switch-off, role change applies, upload accepts real images only); ticked all END tasks in TODO.md; updated PROJECT_EXPLAINED / ARCHITECTURE / USER_GUIDE. Stashed a stray `"file:.."` self-dependency that `npm install` had added to both package.json files (`git stash list`). Verified: server typecheck, client build + lint, logic tests 23/23. **Not verified:** API tests and the browser walkthrough, because this laptop's PostgreSQL 18 still has the wrong password in `server/.env` and no PostGIS (user installing it). Open question to the user: what kind of "simple social media crawler" they want (see chat).
