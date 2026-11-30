# User Guide: Disaster Response Coordinator

This guide explains, step by step and in everyday words, how to set up the platform on your own computer
and how to use every screen and button. You do not need any technical background.

**Contents**

- [Part A: Setting it up on your computer](#part-a-setting-it-up-on-your-computer)
- [Part B: The basics (words, colours, logging in)](#part-b-the-basics)
- [Part C: Guide for the Commander](#part-c-guide-for-the-commander)
- [Part D: Guide for the Admin](#part-d-guide-for-the-admin)
- [Part E: Guide for the Field Responder](#part-e-guide-for-the-field-responder)
- [Part F: Common messages and what to do](#part-f-common-messages-and-what-to-do)
- [Part G: Frequently asked questions](#part-g-frequently-asked-questions)

---

## What is this platform?

During a disaster such as a flood, a control room receives hundreds of messages: phone calls, social media
posts, weather alerts. Many of them describe the same event. This platform helps the control room:

1. **Collect** every report in one place: phone calls typed in by staff, posts from social media, messages
   sent to the control room's Telegram bot, and weather alerts.
2. **Understand** the reports automatically: what happened and how serious it is. Reports are gathered for one
   minute and then handled together, as a **batch**.
3. **Group** reports about the same event into one **incident**.
4. **Sort** incidents so the most urgent one is always at the top.
5. **Suggest** the best ambulance, rescue team or supply truck to send, with the real travel time by road
   and a reason anyone can read.
6. **Keep a person in charge.** Nothing is sent without a commander clicking a button.
7. **Follow** the units on the map as they drive, and let the crew report "Arrived" and "Resolved" from a phone.
8. **Record** every decision, by the computer and by people, with the time.

The demo uses a flood scenario in **Chennai**. All people, vehicles and sample posts in it are made up.

### The three kinds of users

| User | Who they are | What they do on the platform |
|---|---|---|
| **Commander** | Control room staff in charge | Watches incidents, checks the computer's suggestions, sends units, closes incidents |
| **Admin** | The person who manages equipment, vehicles and accounts | Adds, edits and retires ambulances, teams, trucks and shelters; manages user accounts; can view the dashboard |
| **Field Responder** | Ambulance crew, rescue team member, truck driver | Sees their unit's task, the route and the reports, and presses "Arrived" and "Resolved" |

---

# Part A: Setting it up on your computer

Follow this part once, the first time. It takes about 30–45 minutes, mostly waiting for downloads.
The steps are written for **Windows**, which is what the project was built and tested on.

## A1. What you need

- A computer with Windows 10 or 11, at least 8 GB of RAM, and about 3 GB of free disk space
- An internet connection (the map, road routes, address search, AI and social media come from the internet)
- A modern browser: Google Chrome, Microsoft Edge or Firefox

## A2. Install the four programs (one time only)

### 1) Node.js (runs the platform)

1. Go to **https://nodejs.org**.
2. Download the version marked **LTS** (version 24 was used to build this project).
3. Open the downloaded file and click **Next** on every screen, keeping the default options.
4. To check: open the **Command Prompt** (press the Windows key, type `cmd`, press Enter), type
   `node --version` and press Enter. You should see something like `v24.x.x`.

### 2) Git (downloads the code from GitHub, optional)

You only need Git if you want to download the code with a command. You can also download a ZIP file
instead (see A3).

1. Go to **https://git-scm.com/downloads** and download Git for Windows.
2. Install it, keeping the default options.

### 3) PostgreSQL 17 (the database that stores everything)

1. Go to **https://www.postgresql.org/download/windows/** and click the link to download the installer.
2. Choose **version 17** for Windows x86-64.
3. Run the installer:
   - Keep all components ticked (PostgreSQL Server, pgAdmin 4, Stack Builder, Command Line Tools).
   - When asked for a **password**, type one you will remember (for example `postgres`) and **write it
     down**. You will need it in step A5.
   - Keep the port as **5432**.
   - Keep everything else as default and finish.

### 4) PostGIS (adds map and distance features to the database)

At the end of the PostgreSQL installation, a program called **Stack Builder** offers to open. If it does
not, open it from the Start menu (search "Stack Builder").

1. In Stack Builder, choose **PostgreSQL 17 on port 5432** and click **Next**.
2. Open **Spatial Extensions** and tick **PostGIS 3.x Bundle for PostgreSQL 17**.
3. Click **Next**, let it download, then install it, keeping the default options. If it asks whether to
   create a sample database, you can say no.

## A3. Get the code

**Option 1: download a ZIP (easiest)**

1. Open the project's page on GitHub.
2. Click the green **Code** button, then **Download ZIP**.
3. Right-click the downloaded file, choose **Extract All**, and pick a simple place such as
   `D:\Disaster Response Resource Coordinator`.

**Option 2: with Git**

Open the Command Prompt and type (replace the address with the project's GitHub address):

```
git clone https://github.com/<owner>/<repository>.git "D:\Disaster Response Resource Coordinator\disaster-response-coordinator"
```

## A4. Create the empty database

1. Open **pgAdmin 4** from the Start menu.
2. On the left, click **Servers**, then **PostgreSQL 17**. Enter the password you chose in step A2.
3. Right-click **Databases**, choose **Create → Database...**
4. In **Database**, type `drrc` (all small letters) and click **Save**.

You do not need to create any tables. The platform does that by itself in step A6.

## A5. Fill in the settings file

The settings file is not included in the download, for safety. You create it from a template.

1. Open the project folder, then the **server** folder.
2. Find the file **`.env.example`**, copy it, and paste it in the same folder.
3. Rename the copy to exactly **`.env`** (a dot followed by env, nothing else).
   - If Windows hides file endings, tick **View → File name extensions** in File Explorer first, so the file
     does not end up named `.env.txt`.
4. Open `.env` with Notepad or VS Code and change these lines:

| Line | What to put |
|---|---|
| `DATABASE_URL=postgres://postgres:postgres@localhost:5432/drrc` | Replace the **second** `postgres` (the one just before the `@`) with your PostgreSQL password from step A2. If your password is `postgres`, leave the line as it is. |
| `JWT_SECRET=change-this-to-a-long-random-string` | Replace the text after `=` with any long random mix of letters and numbers, at least 16 characters. This keeps logins secure. |
| `GEMINI_API_KEY=` | Optional. Leave empty for now. See step A8 to turn on the AI. |

5. Save the file.

**Optional social media settings** (you can add them any time later, then restart the platform):

| Line | What it is for |
|---|---|
| `MASTODON_TAGS=` | Hashtags to watch on Mastodon, without the # sign, separated by commas. Already filled in with Chennai flood hashtags. No account needed. |
| `BLUESKY_IDENTIFIER=` and `BLUESKY_APP_PASSWORD=` | Your Bluesky handle and an **App Password** (created in the Bluesky app settings, not your main password). Without them Bluesky shows "Not set up". |
| `TELEGRAM_BOT_TOKEN=` | The token of a Telegram bot. In Telegram, open **@BotFather**, send `/newbot`, follow the steps, and paste the token it gives you. People then send reports to your bot. Without it Telegram shows "Not set up". |

Keep these values private, like passwords.

## A6. Install and prepare (one time)

1. Open the **Command Prompt** in the project folder. A quick way: open the folder in File Explorer, click
   the address bar at the top, type `cmd` and press Enter.
2. Type this and press Enter. It downloads the libraries the platform needs and takes a few minutes:

   ```
   npm run setup
   ```

   Use exactly this command. A plain `npm install` is **not** enough: the platform would then stop with
   *"'tsx' is not recognized"* or *"'vite' is not recognized"*.

3. Then type this and press Enter. It creates the tables and loads the Chennai demo data:

   ```
   npm run db:reset
   ```

   At the end you should see `Seeded 33 resources and 6 users.` and a list of logins.

## A7. Start the platform

In the same Command Prompt, type:

```
npm run dev
```

After a few seconds you will see lines beginning with **[server]** and **[client]**, including
`running on http://localhost:4000` and `Local: http://localhost:5173/`.

Now open your browser and go to **http://localhost:5173**. You will see the login page.

- **Keep the Command Prompt window open** while you use the platform. Closing it stops the platform.
- **To stop:** click the Command Prompt window, press **Ctrl + C**, then type **Y** and press Enter if it
  asks "Terminate batch job?".
- **Next time:** you only need `npm run dev`. Run `npm run db:reset` first if you want a fresh start with the
  original demo data.
- **After downloading a newer version of the code:** run `npm run setup` and `npm run db:migrate` once, then
  `npm run dev`.

## A8. Turn on the AI (optional, recommended)

Without an AI key, the platform still works. It understands reports using simple keyword matching and marks
every new incident "Needs checking". With a free Google Gemini key, it understands reports much better and
can also find place names in social media posts.

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Accept the terms if asked. A key is often created for you automatically; otherwise click
   **Create API key**.
3. If the key is labelled "Unrestricted", click **Add restrictions** and choose the Gemini API.
4. Copy the key and paste it into `server/.env` after `GEMINI_API_KEY=` (no spaces, no quotation marks).
   Save the file.
5. In the Command Prompt, stop the platform (Ctrl + C) and type:

   ```
   npm run ai:check
   ```

   `SUCCESS` means the key works, and you will see how the AI read two sample reports. `FAILED` shows the
   reason (see the troubleshooting table in Part F).
6. Start the platform again with `npm run dev`.

The platform uses the model `gemini-3.5-flash-lite` (line `GEMINI_MODEL` in `server/.env`), because the
bigger `gemini-3.5-flash` was too slow on a free key. Keep the key private, like a password. Never share it
in chats or screenshots.

## A9. Run it as a finished product (optional)

For a demo on one computer you can also run the platform the way it would be deployed: one program, one
address.

```
npm run build
npm start
```

Then open **http://localhost:4000**. (The quick "Demo accounts" links on the login page only appear with
`npm run dev`; here you type the email and password.)

## A10. Check that everything works (optional)

```
npm test
```

This runs 38 automatic checks. It uses its own separate database (`drrc_test`), so your demo data is not
touched. At the end you should see `pass 38` and `fail 0`.

---

# Part B: The basics

## B1. Words used on the screens

| Word | Meaning |
|---|---|
| **Report** | One message about a problem: a phone call, a social media post, a message to the Telegram bot, a weather alert. |
| **Batch** | Reports are collected for one minute and then handled together. This group is a batch. |
| **Incident** | One real event (for example, "flooding in Velachery"). Several reports can belong to one incident. |
| **Unit** | Something that can be sent to help: an ambulance, a response team or a supply truck. |
| **Shelter** | A relief camp where people can stay. Shelters are shown on the map but are never sent anywhere. |
| **Severity** | How serious the incident is: Minor, Moderate, Serious, Severe or Critical. |
| **Priority score** | A number from 0 to 100. Higher means more urgent. The platform always explains how it was worked out. |
| **Triage** | Automatically reading a report to decide what kind of incident it is and how serious it is. |
| **Suggested unit** | The unit the platform recommends sending, with a reason. |
| **Override** | When the commander decides to send a different unit from the one suggested. |
| **Needs checking** | The platform is not sure about its reading of a report, so a person should look at it. |
| **Needs your decision** | The platform prepared a suggestion but wants the commander to look carefully (for example, lives are at risk). |
| **Needs a location** | A report about an emergency that does not say where it is. A commander puts it on the map. |
| **History** | The record of everything that happened to an incident, by the computer and by people, with times. |

## B2. Colours

**Incidents** (circles on the map, coloured strip on the left of each incident card):

| Colour | Severity |
|---|---|
| Dark red | Critical |
| Orange | Severe |
| Mustard yellow | Serious |
| Green | Moderate |
| Grey | Minor |

A **bigger circle** means more reports about the same event.

**Units** (small squares on the map, coloured dot next to each unit):

| Colour | Status |
|---|---|
| Green | Available (free to be sent) |
| Blue | On the way (the square moves along the road) |
| Purple | On scene (arrived) |
| Grey | Out of service |

The letter inside each square tells you the kind of unit:
**A** = ambulance, **T** = response team, **S** = supply truck, **H** = shelter.

## B3. Logging in

1. Open **http://localhost:5173** (or http://localhost:4000 when started with `npm start`).
2. Type your **Email** and **Password** and click **Sign in**.
3. While the platform runs with `npm run dev`, the login page shows **"Demo accounts (click to fill in)"**.
   Clicking **Commander**, **Admin** or **Field responder** fills in the details for you.

Demo accounts:

| User | Email | Password |
|---|---|---|
| Commander | commander@drrc.local | Commander@123 |
| Admin | admin@drrc.local | Admin@123 |
| Field responder (Ambulance AMB-01) | responder1@drrc.local | Responder@123 |
| Field responder (Fire team FIRE-01) | responder2@drrc.local | Responder@123 |
| Field responder (Boat team BOAT-01) | responder3@drrc.local | Responder@123 |
| Field responder (Supply truck TRK-01) | responder4@drrc.local | Responder@123 |

After signing in, each user lands on their own starting page:
Commander → **Dashboard**, Admin → **Resources**, Field responder → **My unit**.

## B4. The top bar (on every page)

- **Left:** the platform name (hidden on smaller screens).
- **Middle:** the pages you are allowed to open. The current page is underlined in blue.
  Commander: **Dashboard**, **Log a report**, **Decision log**, **Analytics**.
  Admin: the same plus **Resources** and **Users**. Responder: **My unit**.
- **Right:**
  - **Live** with a green dot: the screen is receiving updates instantly. You never need to refresh.
  - **Reconnecting...** in orange: the connection dropped for a moment. It reconnects by itself and then
    reloads the latest information.
  - Your **name** and **role**.
  - **Alerts**: the list of recent alerts. A number, for example **Alerts (3)**, shows how many arrived since
    you last looked. Click an alert to open its incident. **Clear** empties the list.
  - **Log out**: signs you out.

**Urgent alerts** (for example a new critical incident) also appear as a red banner under the top bar, with
**Open** (go to the incident) and **Dismiss**.

If you stay logged in for more than 12 hours, the platform asks you to log in again with the message
"Your session has expired. Please log in again."

---

# Part C: Guide for the Commander

The commander sees four pages in the top bar: **Dashboard**, **Log a report**, **Decision log** and
**Analytics**.

## C1. The Dashboard at a glance

The dashboard has three columns:

```
┌────────────────────┬───────────────────────────────┬─────────────────────┐
│ Where reports      │                               │                     │
│ come from          │            MAP                │  Units overview     │
│ ────────────────── │   incidents = circles         │       or            │
│ Needs a location   │   units = lettered squares    │  Incident details   │
│ ────────────────── │   (moving when on the way)    │  (when you click    │
│ Active incidents   │                               │   an incident)      │
│ (most urgent first)│                               │                     │
└────────────────────┴───────────────────────────────┴─────────────────────┘
```

On smaller screens the right column moves below the other two. On a phone, everything is stacked from top
to bottom.

## C2. Where reports come from (top-left box)

### Social media monitoring

This reads real posts from the internet and weather alerts. It is **Off** when the platform starts.

- **Turn on** / **Turn off**: starts or stops reading. The line below says, for example,
  *"On · 2 watching, 2 not set up"*.
- **Sources**: shows each source and its state:

| Source | What it reads |
|---|---|
| **Mastodon** | Posts with the Chennai flood hashtags (for example #chennairains) |
| **Bluesky** | Posts matching searches such as "chennai flood" (needs a login in the settings) |
| **Telegram** | Messages that people send to the control room's bot, with their location and photos (needs a bot token) |
| **Weather alerts** | Heavy rain (7.6 mm or more in an hour) or strong wind gusts (62 km/h or more) at 8 places across Chennai |

  The state of each is **Watching**, **Off**, **Problem** (with the reason) or **Not set up** (with the
  setting to fill in, see A5).
- Only posts from the **last 60 minutes** are used, so old news does not become an incident.
- Real posts about one city are rare and usually do not say exactly where they are. For a demo, use the demo
  feed or the flood scenario below.

### Demo feed

Replays 26 made-up posts from people in Chennai during a flood, one every 5 seconds.

| Button | What it does |
|---|---|
| **Start** | Begins sending posts. The text shows "Receiving posts... 3 of 26". |
| **Pause** | Stops for now. |
| **Resume** | Continues from where it paused. |
| **Reset** | Goes back to the first post (posts already received stay on the dashboard). |
| **Replay** | After all 26 are received, plays them again from the start. |

### Run flood scenario

Click **Run flood scenario** and confirm: about 36 sample reports from across Chennai arrive **at once**, as
in a real surge. The message *"36 sample reports are waiting for the next batch."* appears, and they are
handled in the next batch.

### Processing every 60 s

Reports are not handled one by one. They are collected for one minute, then handled together. This box shows:

- **Next batch in 34 s · 5 reports waiting** (or *"Processing a batch now..."*)
- **Last batch** with its result, for example *"36 reports, 21 new, 5 updated, 1 need a location, 3 not
  used."* Click **Details** to see every report of that batch and what happened to it (**Added to an
  incident: incident #12**, **Needs a location**, or **Not used** with the reason, such as "Not an emergency
  report" or "Same text as report #40 (a repost)").

If you see the note *"Automatic classification is in basic mode (keyword rules), so every new incident is
marked for checking"*, the AI key has not been set up (Part A, step A8). Everything still works.

## C3. Needs a location

Some posts describe an emergency but do not say where, for example *"My parents are trapped and the water is
rising, please help!"*. They appear in the orange **Needs a location** box with the computer's guess of the
type and severity. Click **Hide** / **Show** to fold the box.

1. Click **Set location**. A panel opens with the full message (and **Open the original post** if it came
   from a website).
2. Click the spot on the map. The address appears under the map.
3. Click **Save location**. The report is handled with the next batch.

If it needs no action or cannot be located, click **Dismiss report** and confirm.

## C4. The list of active incidents

Below is **Active incidents**, with the total number in brackets. The most urgent incident is always at the
top, and the list re-sorts itself whenever something changes.

**Reading an incident card:**

```
 1  [Critical]  Flooding                              87
 Water entered our street in Velachery, almost waist deep now.
 Velachery, Chennai · 4 min ago · 3 reports
 Waiting for a unit   [Needs checking]   [Unit suggested]   [Needs your decision]
```

| Part | Meaning |
|---|---|
| `1` | Position in the queue |
| `[Critical]` | Severity |
| `Flooding` | Type of incident |
| `87` | Priority score out of 100. Hold your mouse over it to see how it was calculated. |
| Second line | Short description from the first report |
| `Velachery, Chennai · 4 min ago · 3 reports` | Where, when it was first reported, and how many reports describe it |
| Status (coloured text) | **Waiting for a unit** (red), **Unit on the way: BOAT-02** (blue), **Unit on scene** (purple) |
| `Needs checking` | The automatic reading is uncertain; please check it (see C6) |
| `Unit suggested` | A unit has been suggested but not sent yet |
| `Needs your decision` | The supervisor agent wants you to look carefully at its suggestion (see C6) |

**Filters** (tick boxes above the list):

- **Waiting for a unit**: show only incidents that nobody has been sent to yet.
- **Needs checking**: show only incidents whose reading is uncertain.

**Types of incident the platform recognises:** Flooding, Fire, Building collapse, Medical emergency,
Road blocked, Power outage, Food / water shortage, and Other.

**How "same event" reports are grouped:** reports of the same type within about 500 metres of each other (in
the same batch), or of an active incident that received a report in the last 60 minutes, are grouped into one
incident. The report count goes up and so does the priority score. Reports of type "Other" are never grouped.

**Waiting raises priority:** an incident still waiting for a unit gains 2 points every 10 minutes (up to 20),
so it is not forgotten under newer ones.

## C5. The map

- **Circles** are incidents, coloured by severity. Bigger circles have more reports.
- **Lettered squares** are units and shelters, coloured by status (see B2). **A unit on its way moves along
  the road** on the map (10 times faster than real life, so a demo can be watched).
- **Hover** over any circle or square to see its name, type and status.
- **Click a circle** to open that incident's details on the right. The map moves to it, and the selected
  circle gets a dark outline. The address bar shows the incident number (for example `/?incident=12`), so a
  reload keeps it open.
- **Zoom** with the **+** and **−** buttons, or with your mouse wheel. **Drag** to move around.
- **Show shelters** (tick box, top-right of the map): untick to hide shelters and see the units more clearly.
- A **dashed blue line** shows the road route of the suggested unit, or of the unit on its way.
- The **legend** at the bottom-left explains the colours and letters.

## C6. The Units overview and incident details (right column)

**When no incident is open**, the right column shows the **Units overview**: four boxes counting units that
are **Available**, **On the way**, **On scene** and **Out of service**; a list for each kind of unit (e.g.
**AMBULANCES (8 OF 9 FREE)**); and the shelters with how many people are there (red when 90% full or more).

**Click an incident card or circle** to see **Incident details**, with these sections from top to bottom.
Click **Close** (top-right) to go back to the Units overview.

### Summary (top)
Severity, type, the "Needs checking" tag if any, the description, the incident number and address, when it
was first reported, how many reports, and its current status.

### Priority
For example: **Score 87 out of 100**, followed by the explanation:
*"Severity 5 gives 75 pts, incident type gives 10 pts, 1 confirming report adds 2 pts."*
It also says when waiting time or a commander changed the score, for example *"..., waiting for a unit adds
4 pts, a commander added 10 pts."*

How the score is built:
- **Severity:** 15 points per level (Critical = 75)
- **Type:** up to 15 points (building collapse and fire count most, then medical, then flooding...)
- **Extra reports:** 2 points for each additional report about the same event, up to 10
- **Waiting:** 2 points every 10 minutes without a unit, up to 20
- **Your change:** up to 30 points up or down

**Change priority:** choose **+5** to **+30 points (more urgent)** or **−5** to **−30 points (less urgent)**,
type a **Reason**, and click **Save**. Choose **No manual change** to remove it.

### Classification: checking the automatic reading
This shows **who classified the incident** and **how sure** they were:

- **Classified by the AI triage agent · 85% sure**: read by the AI
- **Classified by keyword rules (AI not used) · 50% sure**: read by simple keyword matching
- **Checked by a commander**: a person has confirmed or corrected it

Below it is a short explanation of why it was classified this way.

When the incident is marked **Needs checking**, this section has a light orange background and asks
**"Is this classification correct?"**:

- **Yes, looks right**: confirms the reading. The "Needs checking" tag disappears.
- **No, change it**: opens two drop-down lists, **Type** and **Severity** (5 – Critical down to 1 – Minor).
  Click **Save** (or **Cancel**). The priority score is recalculated immediately and the list re-sorts.

Even when an incident does not need checking, you can click **Change** to correct it.
Once a commander has checked an incident, new reports about the same event will not overwrite the
commander's choice.

### Response: sending help

This section changes depending on the incident's stage.

**Stage 1: nobody sent yet ("Waiting for a unit")**

Usually a suggestion is **already prepared**: after every batch, the supervisor agent prepares a suggestion
for every incident waiting for a unit, starting with the most urgent. It never suggests the same unit for two
incidents; the more urgent incident keeps it.

You will see:
- **Prepared by the supervisor agent** (or **Suggested by the dispatch agent** if you asked yourself)
- the unit's code and name, and the travel time and distance by road, e.g. **9 min by road · 6.5 km**
  (if it says *(estimate)*, the road service could not be reached and the time is a rough guess)
- a plain-language reason, for example: *"BOAT-02 recommended: 9 min by road (6.5 km), 2 min faster than
  BOAT-03. Carries water rescue boat."* If a better unit is kept for a more urgent incident, the reason says
  so: *"BOAT-01 would be 3 min faster, but it is kept for incident #5, which is more urgent."*
- an orange box **Needs your decision:** with the reasons, when you should look carefully:
  *uncertain classification*, *lives at risk*, *best unit kept for a more urgent incident*, or *suggested unit
  lacks some equipment*
- the route as a dashed blue line on the map

If no suggestion is shown, click **Find the best unit** (it says "Finding the best unit..." for a moment).

Then decide:
- **Send BOAT-02** (the button shows the suggested unit's code): sends the suggested unit.
- **Choose another unit**: send a different unit (see below).
- **Other units considered**: the other units it compared, with travel times and missing equipment.
- **Ask for a fresh suggestion**: asks again, for example if a closer unit has just become free.

Which kind of unit is suggested for each incident type:

| Incident | Unit suggested | Preferred equipment |
|---|---|---|
| Medical emergency | Ambulance | Advanced life support (for Severe and Critical) |
| Fire | Response team | Fire-fighting |
| Flooding | Response team | Water rescue boat |
| Building collapse | Response team | Search & rescue |
| Road blocked | Response team | Heavy equipment |
| Power outage | Response team | Electrical repair |
| Food / water shortage | Supply truck | Food & water |
| Other | Response team or ambulance | — |

If nothing suitable is free, you will see *"No suitable unit is available right now. Try again when a unit
is free."* The incident stays in the queue.

**Choosing a different unit (override)**

1. Click **Choose another unit**.
2. A list appears: first the units the platform compared (the suggested one is marked "suggested" and cannot
   be picked here), then **Other available units**.
3. Click the circle next to the unit you want. Its route appears on the map.
4. Optionally type a **Reason**, e.g. "crew already knows the area". It is saved in the History.
5. Click **Send selected unit** (or **Cancel**).

**Two more ways to send help (below the suggestion):**

- **Add to a supply truck's trip** (only for **Food / water shortage**): choose a truck that is already on a
  food / water trip and click **Add as extra stop**. The truck finishes its current stop first; the later
  stops are put in the best order.
- **Redirect a unit that is on its way elsewhere**: choose a unit that is on its way to another incident,
  optionally type a **Reason**, and click **Redirect here**. Its first incident goes back to the queue and
  waits for another unit.

**Closing an incident that needs no unit**

For false alarms or messages that need no action: at the bottom of the Response section, click **Close this
incident** (next to "No unit needed?") and confirm. The History records that it was closed without a unit.

**Stage 2: unit on the way**

You will see, for example, **"BOAT-02 is on the way."**, how far it still is (**"BOAT-02 is about 6 min away
(4.1 km)."**), who sent it and when, and whether it was the suggested unit or an override (with the reason).
For a truck trip it says which stop this is.

- When the unit reaches the spot on the map, you get an alert and the text says **"BOAT-02 has reached the
  incident. Confirm with "Mark as arrived"."**. The platform does not mark it as arrived by itself: a person
  confirms.
- Click **Mark as arrived** when the crew confirms (or the crew presses **Arrived** on their phone). The unit
  turns purple.
- If a road on the unit's way is reported blocked, the platform looks for another route around it. If it
  finds one, the unit takes it and you get an alert ("Unit re-routed"); if not, you get the alert **"Route
  passes a road blockage"** and can redirect the unit.

**Stage 3: unit on scene**

- When the work is finished, click **Mark as resolved** and confirm (or the crew presses **Resolved**).
  The incident leaves the active list and the unit becomes **Available** (green) again. A supply truck with
  more stops drives on to its next stop instead.

### Reports
Every report that belongs to this incident: the full text, any **photo** (click it to see it larger), where
it came from (**Phone / walk-in**, **Demo feed**, **Mastodon**, **Bluesky**, **Telegram**, **Weather alert**),
who reported it, the time, and **Original post** for posts from a website.

**Some reports are a different event?** Click it, tick the reports that belong to another event, and click
**Move ... to a new incident**. The new incident gets the same classification and is marked for checking.

### Same or different event
**Same event as another incident?** Choose the incident it belongs to (the nearest are listed first) and click
**Merge**, then confirm. Its reports move there and this incident is closed. This is only possible while no
unit is assigned to it.

### History
A timeline of everything that happened to this incident, oldest first:

- **blue dots**: decisions by the computer (Triage Agent, Supervisor Agent, Dispatch Agent, Routing Agent)
- **green dots**: actions by people (with the person's name)
- **grey dots**: system events (for example "reached the incident location (simulated GPS)")

Nothing can be deleted from this record.

## C7. Logging a report (for example, a phone call)

Click **Log a report** in the top bar.

**Left box:**

1. **What happened?** Type what the caller says. Include who is affected, how many people, and anything
   dangerous. It must be at least 10 characters long.
2. **Reported by (optional):** the caller's name or phone number.
3. **Photo (optional):** choose a JPG, PNG or WebP picture, up to 5 MB.
4. **Location:** shows the chosen place once you pick it (next step).

**Right box: choose where it happened (two ways):**

- **Search:** type a street, area or landmark in **Find a place** (at least 3 letters), then click
  **Search** or press Enter. Click the right result in the list. The map moves there and drops a pin.
- **Click on the map:** click the exact spot. A pin appears and the address is looked up automatically.

Then click **Save report**.

**The result screen:** first it says *"It will be classified with the next batch, in about 34 seconds."* You
can wait, or carry on. When the batch has run, the screen shows by itself:
- either **"A new incident #19 was created"**, or that the report **looks like the same event as an existing
  incident** and was added to it (with the new report count)
- the **Type**, **Severity**, **Priority score**, and **who classified it** (AI or keyword rules) and how sure
- whether it was **marked for checking** on the dashboard

Click **Go to dashboard** or **Log another report**.

If you forget the location, you will see *"Please choose where it happened: search for a place or click on
the map."*

## C8. The Decision log

Click **Decision log** in the top bar. It lists every decision by the agents and every action by people,
newest first: **When**, **Who** (agent, person or system), **What happened**, and **About** (click an incident
number to open it on the dashboard).

- **Agents, people and system**: show only agents, only people or only the system.
- The second list chooses an area: **Sending units**, **Supervisor agent**, **Incidents**, **Reports**,
  **Batches**, **Unit movement**, **Demo feed and scenario**, **Social media monitoring**, **Resources**,
  **User accounts**, or **Everything**.
- **Search** for a word, such as a unit code (AMB-04) or a name.
- **Load older entries** at the bottom shows 50 more. **Refresh** reloads the list.

## C9. Analytics

Click **Analytics** in the top bar, and choose the period (**Last 24 hours**, **Last 7 days**, **Last 30
days**, **Everything**). The page shows:

- **Incidents**, **Resolved**, **Still active**, and the **average time to send a unit**, **time on the job**
  and **time to resolve**
- **Agent suggestions**: how often a commander sent the suggested unit, split by supervisor agent and dispatch
  agent, and recent reasons for overriding
- **Classification**: who classified the incidents (AI, keyword rules, commander) and how often commanders
  confirmed or corrected them; how many **batches** ran and how many AI calls they used
- **By type of incident**: counts and times per type
- **How busy each unit was**: jobs, time on jobs, and the share of the period it was busy
- **Response time per incident**: the latest resolved incidents
- **Where reports came from**

## C10. A typical shift, start to finish

1. Log in, turn on **Social media monitoring**, and look at the top of the incident list.
2. Put any **Needs a location** reports on the map.
3. Open the top incident. If it says **Needs checking**, confirm or correct it.
4. Read the prepared suggestion (look carefully at **Needs your decision**), then **Send** or **Choose another
   unit**.
5. Move to the next incident that is "Waiting for a unit" (use the filter).
6. Watch the units on the map; react to alerts; confirm arrivals and resolutions (or let the crews do it).
7. Close false alarms with **Close this incident**; log phone calls with **Log a report**.

---

# Part D: Guide for the Admin

The admin sees six pages: **Dashboard**, **Log a report**, **Decision log**, **Analytics**, **Resources** and
**Users**. After login, the admin starts on **Resources**.

## D1. The Resources page

A table of every ambulance, response team, supply truck and shelter.

| Column | Meaning |
|---|---|
| **Code** | Short unique name, e.g. AMB-04 |
| **Name** | Full name, with the home area underneath |
| **Type** | Ambulance, Response team, Supply truck or Shelter |
| **Status** | Available, On the way, On scene, Out of service, or Retired. If the unit is out on a job, it also shows "Incident #12". |
| **In use** | How much of its capacity is taken, e.g. `0 / 2` (patients), `120 / 200` (people in a shelter) |
| **Equipment** | What the unit carries, e.g. Advanced life support, Trauma kit |

**Finding a resource** (above the table): the **search box** (code, name or area), **All types**, **All
statuses**, and **Show retired** (retired resources are shown in grey).

The table updates by itself when a unit's status changes elsewhere, for example when a commander sends it.

## D2. Adding a new resource

1. Click **Add resource** (top-right). A form opens on the right side of the screen.
2. Fill in **Code** (e.g. `AMB-10`), **Type**, **Name**, **Home base / area**, **Status** (usually
   **Available**), **Capacity** (the hint says what it means for the type), **Currently in use**,
   **Equipment / capabilities** (not shown for shelters; this matters for the suggestions), and **Location**
   (click on the small map).
3. Click **Add resource**. The new resource appears in the table, on every commander's map and in their Units
   overview, instantly.

Click **Cancel** to close the form without saving. (Clicking outside the form does not close it.)

## D3. Editing a resource

1. Click **Edit** on the resource's row.
2. Change anything and click **Save changes**.

You **cannot change the status** of a unit that is out on a job. The status box is locked and says
"Locked while assigned to incident #12". The commander must resolve that incident first.

## D4. Retiring and bringing back a resource

- **Retire:** for a vehicle that is sold, scrapped or permanently unavailable. Click **Retire** and confirm.
  It disappears from the commanders' map and lists and is never suggested again. Its history is kept. A unit
  on a job cannot be retired until its incident is resolved.
- **Bring back:** tick **Show retired**, find the resource and click **Bring back**. It returns as
  **Available**.

## D5. User accounts (the Users page)

Click **Users** in the top bar. The table shows each account's **Name**, **Email**, **Role**, **Unit** (for
field responders) and **Status** (**Active** or **Switched off**).

- **Add account**: fill in **Name**, **Email (used to log in)**, **Role**, for a field responder the **Unit
  this person crews**, and a **Password** (at least 8 characters), then click **Add account**. Tell the person
  their password in person, not by message.
- **Edit**: change the name, role or unit. To set a new password, type it in **New password**; leave it empty
  to keep the current one. Click **Save changes**.
- **Switch off**: the person can no longer log in, and if they are logged in right now they are logged out at once (confirm first). Use this when someone leaves; their name
  stays in the history. **Switch on** gives access back.

You cannot switch off your own account or remove your own admin role.

A field responder only sees tasks when they are linked to a unit.

## D6. What else the admin can do

- **Dashboard:** the admin sees exactly what the commander sees, updated live, but **cannot** send units,
  confirm classifications, change priorities, set locations or close incidents. Those buttons are not shown.
- **Social media monitoring, demo feed and flood scenario:** the admin can turn them on and off.
- **Log a report**, **Decision log** and **Analytics**: work exactly as described in Part C.

---

# Part E: Guide for the Field Responder

The field responder sees one page: **My unit**. It is designed for a mobile phone.

## E1. The My unit page

- A greeting with your first name.
- **Your unit:** its code and name (e.g. **AMB-01** Ambulance 1), its type and its status.
- When there is no task: **"No task assigned at the moment."** The task appears here by itself when the
  control room sends your unit (and you get an alert).

## E2. When your unit has a task

**Your task** shows:
- the severity and type, the description, the incident number and the address
- three steps: **On the way**, **On scene**, **Resolved** (finished steps are green)
- how far you still are, for example **"About 8 min away · 5.8 km"**, or **"You have reached the incident."**
- a big button:
  - **Arrived**: press it when you are on scene. The control room sees it at once.
  - **Resolved**: appears after "Arrived". Press it when the work is finished and confirm.

Below it:
- **A map** with your route (blue line), your unit (moving square) and the incident (circle).
- **Stops on this trip** (supply trucks with several stops), in order; the current one in bold. After you
  resolve a stop, the next one appears by itself.
- **What people reported**, with photos, the source and the time.

If the control room changes your task, adds a stop, or a road ahead is blocked and your route changes, the
page updates by itself and you get an alert.

If you see *"You are not linked to a unit yet. Please contact the administrator."*, your account has not been
connected to a vehicle or team.

For privacy, a responder can only see their own unit and its task.

---

# Part F: Common messages and what to do

## Messages inside the platform

| Message | What it means | What to do |
|---|---|---|
| Incorrect email or password. | The login details are wrong. | Check for typing mistakes and capital letters. |
| This account has been switched off. Please contact the administrator. | An admin switched your account off. | Ask the admin. |
| Your session has expired. Please log in again. | You were logged in for more than 12 hours. | Log in again. |
| You do not have permission to do this. | Your role is not allowed to do that action. | Ask a commander or admin. |
| No suitable unit is available right now. Try again when a unit is free. | Every suitable unit is busy, out of service, or kept for more urgent incidents. | Resolve finished incidents to free units, then try again. |
| (unit) is no longer available. Ask the agent for a new recommendation. | Someone sent that unit somewhere else in the meantime. | Click **Ask for a fresh suggestion**. |
| This recommendation was already answered or replaced. Please refresh it. | Another commander already acted on it. | Look at the updated panel; ask for a fresh suggestion if needed. |
| A unit has already been dispatched to this incident. | Someone already sent a unit. | No action needed. |
| That is the recommended unit. Use "Send" to accept the recommendation. | You chose the suggested unit under "Choose another unit". | Cancel and click **Send** instead. |
| A shelter cannot be dispatched. Please choose a unit. | Shelters stay where they are. | Choose a vehicle or team. |
| A unit must be on its way to this incident before it can arrive on scene. | No unit is going to this incident yet (or it is a later stop of a truck trip). | Send a unit first, or wait for the truck's current stop. |
| This incident is already resolved. | It was closed already. | No action needed. |
| The change can be at most 30 points | The priority change is too big. | Choose a value between −30 and +30. |
| Choose a different incident to merge into. | You chose the same incident. | Choose another one. |
| Both incidents must still be active to merge them. | One of them was resolved meanwhile. | No action needed. |
| Incident #12 has a unit assigned. Merge it the other way round, or resolve it first. | Incidents with a unit cannot be merged away. | Merge the other incident into this one instead. |
| At least one report must stay with the original incident. | You ticked every report to split. | Leave at least one unticked. |
| Some of the chosen reports do not belong to this incident. | The reports changed meanwhile. | Close and reopen the incident, then try again. |
| Only supply trucks can serve several places in one trip. | Trips with stops are for supply trucks. | Choose a supply truck. |
| Trips with several stops are only for food / water shortage incidents. | Both the truck's trip and this incident must be food / water shortages. | Send a unit normally. |
| (truck) is not on a trip. Send it with "Send" or "Choose another unit" instead. | The truck has no current job. | Send it normally. |
| (unit) is not on its way to an incident, so it cannot be redirected. | Only units on their way can be redirected. | Choose a unit that is on its way. |
| (unit) is on a trip with several stops and cannot be redirected. | Trucks on multi-stop trips keep their trip. | Choose another unit. |
| That incident already has a unit assigned. | Someone sent a unit meanwhile. | No action needed. |
| This report is no longer waiting for a location. Someone may have handled it already. | Another commander set its location or dismissed it. | No action needed. |
| Please choose a photo (JPG, PNG or WebP). | The file is not a supported picture. | Choose a JPG, PNG or WebP photo. |
| The photo is too large. The limit is 5 MB. | The photo file is too big. | Choose a smaller photo. |
| Press "Arrived" first, when you are on scene. | (Responder) "Resolved" comes after "Arrived". | Press **Arrived** first. |
| Your unit has no task right now. | (Responder) There is nothing to update. | No action needed. |
| Another account already uses (email). | Emails must be unique. | Use a different email, or edit the existing account. |
| The password must be at least 8 characters | The new password is too short. | Choose a longer password. |
| You cannot switch off your own account. / You cannot remove your own admin role. Ask another admin to do it. | Protection against locking yourself out. | Ask another admin. |
| (unit) is assigned to incident #12. Resolve that incident first, then change the status. | You tried to change the status of a unit on a job. | Ask the commander to resolve that incident first. |
| Another resource already uses the code "AMB-10". | Codes must be unique. | Choose a different code. |
| Please choose where it happened: search for a place or click on the map. | The report has no location. | Search or click on the map. |
| Address lookup is not available right now. Please pick the spot on the map. | The address search service could not be reached. | Click directly on the map instead. |
| Cannot reach the server. Check your connection and try again. | The platform's server is not running, or the connection dropped. | Check that `npm run dev` is still running (Part A7). |

## Problems when setting up or starting

| Problem | What to do |
|---|---|
| `npm` is not recognised | Node.js is not installed, or the Command Prompt was opened before installing it. Install Node.js (A2) and open a new Command Prompt. |
| `'tsx' is not recognized` or `'vite' is not recognized` | The server and client libraries are not installed. Run `npm run setup` (A6), not just `npm install`. |
| `Cannot connect to the database` | PostgreSQL is not running, or the password in `server/.env` is wrong. Check `DATABASE_URL` (A5). |
| `database "drrc" does not exist` | Create the database (A4). |
| `Migration 001_init.sql failed` mentioning postgis | PostGIS is not installed for PostgreSQL 17. Install it (A2, step 4) and run `npm run db:reset` again. |
| `Invalid configuration in .env` | A line in `server/.env` is missing or wrong. The message names the line, e.g. `JWT_SECRET` must be at least 16 characters. |
| Port 4000 or 5173 already in use | The platform is already running in another window, or another program uses that port. Close the other window and try again. |
| The map is grey | No internet connection. The map pictures come from OpenStreetMap online. |
| Travel times say "(estimate)" | The free road routing service could not be reached. The platform keeps working with rough estimates. |
| Bluesky or Telegram says "Not set up" | Their settings are empty in `server/.env` (A5). Everything else works. |
| A source says "Problem" | Click **Sources** to read the reason. It retries by itself, waiting longer each time. |
| `npm start` says "The web app is not built yet" | Run `npm run build` first (A9). |
| `npm run ai:check` says FAILED: "API key not valid" | The key was copied wrongly. Copy it again, with no spaces. |
| ... FAILED: "permission" or "restricted" | Restrict the key to the Gemini API in AI Studio (A8, step 3). |
| ... FAILED: "quota" or "429" | You have reached the free limit. Wait and try again later. |
| ... FAILED: "The operation was aborted due to timeout" | The model answered too slowly. Keep `GEMINI_MODEL=gemini-3.5-flash-lite` in `server/.env`. |
| ... FAILED: "model not found" | In `server/.env`, change `GEMINI_MODEL` to another model listed in Google AI Studio. |

---

# Part G: Frequently asked questions

**Does the platform ever send a unit on its own?**
No. It only suggests (even the supervisor agent only prepares suggestions). A commander must click **Send**
or choose another unit.

**Why do new reports take up to a minute to appear?**
Reports are collected for one minute and then handled together. This lets the AI read them all in one go and
group reports about the same event before anything is created.

**Do I need to refresh the page?**
No. As long as the top bar says **Live**, everything updates within about a second. If it says
**Reconnecting...**, wait a moment; it catches up by itself.

**Two commanders are working at the same time. Can they send the same unit to two places?**
No. The platform checks this at the moment of sending. The second person sees a message that the unit is no
longer available. The supervisor agent also never suggests one unit for two incidents.

**Why is an incident marked "Needs checking"?**
The automatic reading is not confident enough (below 60% sure), or the AI is not set up and simple keyword
matching was used. Confirm or correct it with the buttons in the Classification section.

**What does "Needs your decision" mean?**
The supervisor agent prepared a suggestion but wants you to look carefully: the classification is uncertain,
lives are at risk, a better unit is kept for a more urgent incident, or the suggested unit lacks equipment.

**Why was the suggested unit not the closest one on the map?**
Because the platform uses real travel time by road, not straight-line distance. A unit that looks close may
be across a river or need a long detour. It may also prefer a unit with the right equipment, or keep the
closest unit for a more urgent incident. The reason text says which.

**Why are some social media posts not used?**
They were older than one hour, were not about an emergency (jokes, forecasts, news about other places), or
were reposts of a post already received. The batch **Details** shows the reason for each.

**Where do resolved incidents go?**
They leave the active list. Their full record stays, including the History, the Decision log and the
Analytics.

**Can I undo "Mark as resolved"?**
No. If an incident flares up again, log a new report; it will create a new incident.

**How do I start the demo again from the beginning?**
Stop the platform (Ctrl + C), run `npm run db:reset`, then `npm run dev`. This **deletes all incidents and
changes** and reloads the original demo data.

**Is the data real?**
The map and Chennai locations are real (from OpenStreetMap). Posts read from Mastodon, Bluesky or Telegram are
real public posts or messages. All people, phone numbers, vehicles and sample posts in the demo are made up.

**Does it work on a phone?**
Yes. The pages rearrange themselves for small screens. The responder page is designed mainly for phones.
