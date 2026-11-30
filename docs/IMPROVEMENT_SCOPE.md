# Improvement scope

What was added for the end-term, what could still be improved, and the honest limitations of the current
version.

---

## 1. Built for the end-term

Task numbers refer to [TODO.md](../TODO.md). All of them are done.

| # | Feature | SRS | How it works (short) |
|---|---|---|---|
| 51 | **Social media crawler** | 4.1 | Mastodon hashtags (no account), Bluesky search (app password), Telegram bot (long polling, locations, photos); saved cursors, 60-minute age limit, no duplicates, backoff; dashboard switch |
| 52 | **Batch processing** | 4.1, 4.2 | Every source only queues; every 60 s the whole queue is processed together with one AI call; "Needs a location" list for posts without a place |
| 11 | **Weather / hazard feed** | 4.1 | Open-Meteo hourly rain and wind gusts for 8 Chennai localities; alerts above 7.6 mm/h or 62 km/h |
| 9 | **Image on reports** | 4.1 | Upload on the form (multer, `server/uploads`), Telegram photos; shown in the incident and on the responder's phone |
| 18 | **Urgency aging** | 4.3 | Every minute, waiting incidents gain 2 points per 10 minutes (max 20) |
| 19–20 | **Re-prioritise, merge / split** | 4.3 | Commander tools on the incident panel |
| 23 | **User management** | 2 | Users page: add, edit, link responders to units, new password, switch off/on |
| 25 | **Multi-stop routing** | 4.6 | Supply trucks take several food / water stops; order by the OSRM trip service |
| 26 | **Live re-routing** | 4.6 | OSRM alternatives around reported road blockages (or an alert); commander redirect |
| 30–32 | **Supervisor Agent** | 4.7 | LangGraph graph: batch (Triage) → suggestions for every waiting incident (Dispatch + Routing) → escalation; no unit offered twice |
| 37 | **Decision log page** | 4.8 | Filters by who, area and text; paging |
| 38–40 | **Responder mobile view** | 4.9 | Task, route map, stops, reports, "Arrived" / "Resolved" |
| 41 | **Vehicle simulation** | 4.10 | Units drive along the OSRM path (10× speed); a person confirms arrival |
| 42–43 | **Notifications** | 4.11 | In-app alerts and an urgent banner for the control room and responders |
| 44 | **After-action analytics** | 4.12 | Response times, acceptance rate, utilisation, classification, batches, sources |
| 47 | **Automated tests** | — | 38 tests with Node's built-in runner, on a separate test database |
| 48 | **Flood demo scenario** | 9 | One click queues 36 sample reports |
| 50 | **Production build** | — | `npm run build` + `npm start`: one process serves the app, API and live updates; pages load on demand |

---

## 2. Improvements still possible

### Scalability

| Today | Improvement | Why |
|---|---|---|
| Public OSRM demo server | **Self-hosted OSRM** with Chennai / Tamil Nadu map data (Docker) | No rate limits, works offline, faster. Only `OSRM_URL` in `.env` changes. A self-hosted server can also be given road closures, which the public one cannot. |
| Public Nominatim, in-memory cache | Self-hosted geocoder or a paid API; cache in the database | Nominatim allows 1 request/s; the cache is lost on restart. |
| Batch processor inside the web server | **Job queue** (e.g. BullMQ + Redis) with worker processes | Very large bursts would not slow the API. |
| Trips, alerts and caches in memory | Database or Redis | Run several server instances behind a load balancer. |
| One Socket.IO server | **Redis adapter** for Socket.IO | Events reach every screen across several servers. |
| Full lists returned | **Pagination** for resolved incidents and resources | Keeps responses small at city scale. |

### Feature ideas

- **More than one unit per incident** (e.g. a boat and an ambulance for a flood with injuries).
- **Nearest shelter with free space** suggestion for evacuations (shelter capacity and occupancy are stored).
- **Return to base** for units after an incident is resolved.
- **Telegram replies after processing** ("a unit is on its way") and Tamil-language bot messages.
- **Tamil language** support in the triage prompt and the interface.
- **Printable incident summary** for handover between shifts.
- **Weather forecast warnings** (a few hours ahead) in addition to the current hour.

### Security

- Rate limiting and lockout on the login endpoint.
- Token in an httpOnly cookie instead of `localStorage`, plus refresh tokens.
- Password reset by email; force a password change on first login.
- Serve photos only to logged-in users.
- HTTPS in production.

### AI quality

- Build an **evaluation set** of labelled reports and measure accuracy of AI vs keyword rules.
- Add a few example reports (few-shot) to the prompt for better Indian-English / Tanglish understanding.
- Tune the urgency weights using the analytics (acceptance rate, response times).

### Engineering

- A CI pipeline (type-check, lint, tests on every push).
- Docker Compose to start PostgreSQL + PostGIS + the app with one command.
- Structured logging (e.g. pino) and basic monitoring.
- Browser tests in the repository (they were run with Playwright from outside the project).

---

## 3. Known limitations

Stated honestly, so nobody is surprised during the demo:

1. **Single server instance**: trips, the alert counter, the Nominatim cache and the demo feed progress live
   in memory (the report queue, crawler cursors and batches are in the database).
2. **Internet needed** for map tiles, Gemini, OSRM, Nominatim and the social platforms (routing falls back to
   estimates, triage to keyword rules).
3. **Real posts are rare and vague**: few public posts mention Chennai emergencies, and most have no GPS. The
   demo feed and the flood scenario exist for demos; posts without a place go to "Needs a location".
4. **Bluesky and Telegram were not tested live**, because no Bluesky login or Telegram bot token has been
   added yet. Mastodon, Open-Meteo, Gemini, OSRM and Nominatim were tested live.
5. **Re-routing depends on OSRM alternatives**: the public server often returns only one route, so the
   result is then an alert to the commander rather than a new route.
6. **One unit per incident** (supply trucks may serve several incidents, not the other way round).
7. **Keyword fallback is basic**: it can misread context, which is why its results are always marked
   "Needs checking".
8. **Reports wait up to one batch window** (60 s) before they appear, by design.
