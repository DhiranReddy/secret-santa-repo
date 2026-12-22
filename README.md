<p align="center">
  <img src="public/favicon.svg" width="72" alt="Secret Santa logo">
</p>

<h1 align="center">Secret Santa</h1>

<p align="center">
  <b>Gift exchanges, minus the spreadsheet. A team creates a room, invites people by email, and the app runs the draw, the reminders and the grand reveal.</b>
</p>

<p align="center">
  <a href="#run-it-locally"><b>Run it locally</b></a> ·
  <a href="#product-tour">Product tour</a> ·
  <a href="#organiser-console">Organiser console</a> ·
  <a href="#settings-env">Settings</a> ·
  <a href="#docker">Docker</a>
</p>

<p align="center">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white">
  <img alt="Express" src="https://img.shields.io/badge/Express-000000?logo=express&logoColor=white">
  <img alt="Storage" src="https://img.shields.io/badge/storage-JSON_files_or_Upstash_Redis-DC382D?logo=redis&logoColor=white">
  <img alt="Email" src="https://img.shields.io/badge/email-any_SMTP_·_Resend-555">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white">
</p>

<p align="center">
  <img src="docs/media/reveal.gif" width="900" alt="The grand reveal: a Santa is named, the room guesses, then the giftee is revealed with confetti">
  <br><sub>The grand reveal on exchange day, running locally with a demo team.</sub>
</p>

---

## What Secret Santa is

Running a team gift exchange usually means a spreadsheet, a hat and someone who knows every match. This app takes that job over. Each team gets its own **room** with a 6-character code: people join, pick a name during the picking window, send anonymous hints and mark their gift as ready, and on exchange day the whole team watches a full-screen reveal.

Rooms are fully separate, so one deployment can host many teams, and the same email can join several rooms.

> Designed and built by **Dhiran Reddy**.

---

## Product tour

### Join with a room code

<img src="docs/media/home.gif" width="900" alt="Home page with the room code form and Create a room">

People enter the room code from their organiser or open their invite link. Anyone can create a room for their own team in about two minutes.

### Everything a participant needs on one page

<img src="docs/media/member.gif" width="900" alt="Participant view with countdown, who they're gifting, checklist and key dates">

A countdown to exchange day, who you're gifting, the budget, a checklist (lunch, pick your name, reveal clue, gift ready) and the key dates.

### An organiser dashboard

<img src="docs/media/overview.gif" width="900" alt="Organiser dashboard with counts, needs attention, status and run of show">

How many people are in the draw, have picked and have their gift ready, who needs chasing, the room's status and the run of show. Everything can be downloaded as an Excel file.

### Manage every participant

<img src="docs/media/participants.gif" width="900" alt="Participants table with lunch, picked, gift and clue status">

Search and filter, send reminders, and manage each person: reset a password, make them a co-organiser, take them out of the draw or remove them. Matches stay hidden until you choose to show them, in case someone can see your screen.

### Invites, rules and settings

<img src="docs/media/invites.png" width="900" alt="Invites page">

Invite people by pasting emails. Each person gets a personal join link, or a link to copy if email isn't set up.

<img src="docs/media/rules.png" width="900" alt="Pairing rules page">

Pairing rules stop two people from drawing each other.

<img src="docs/media/settings.gif" width="900" alt="Settings with event details, picking mode and danger zone">

Edit the event details and dates, open or close picking, close sign-ups early, show everyone their Secret Santa after the event, or reset the draw.

*All screens show the app running locally with a made-up team.*

---

## Tech stack

| Layer | Technology |
| --- | --- |
| **Server** | Node.js, Express, signed session cookies |
| **Web** | Plain HTML, CSS and JavaScript served by the same app |
| **Storage** | JSON files with automatic backups, or Upstash Redis on hosts without a disk |
| **Email** | Nodemailer with any SMTP service; Resend's batch API for large invite lists |
| **Deploy** | Docker, or Vercel with Redis |

## By the numbers

| | |
| --- | --- |
| API routes | **38** |
| Application code | **~3.4k lines** of JavaScript |
| Email limits per room | **150 a day, 500 in total** (configurable) |

---

## Run it locally

```bash
npm install
npm start
```

- Home: http://localhost:3000
- Organiser console: http://localhost:3000/admin (sign in to your room as an organiser first)
- Platform owner: http://localhost:3000/platform

Data is stored in `data/rooms/<CODE>.json`, with backups in `data/backups/<CODE>/`.

## Organiser console

- **Dashboard:** in-draw, picked and gifts-ready counts, invites, what needs chasing, and run of show.
- **Participants:** search and filter, show or hide matches, copy emails, email reminders, and **Manage** each person:
  - reset password
  - make co-organiser
  - take out of, or add to, the draw
  - remove
- **Invites:** send email invites or create invite links, see who has joined, and share the room code and link.
- **Pairing rules:** stop two people from drawing each other.
- **Settings:**
  - edit event details: team, event name, note, budget, dates, timezone, allowed email domain, and who can join (code or invite-only)
  - picking: by dates, open now, or closed
  - close sign-ups early
  - reveal Santas after the event
  - reset the draw
- **Grand reveal:** a full-screen presentation that follows the circle of givers.

## Settings (`.env`)

| Key | Meaning |
|---|---|
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Platform owner login for `/platform` |
| `SESSION_SECRET` | Long random string that signs login cookies |
| `ALLOW_ROOM_CREATION` | `no` stops new rooms being created from the home page |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Email for invites, confirmations and reminders. Works with any SMTP service, e.g. Resend or Brevo. |
| `APP_URL` | Public site address used in email links. If blank on Vercel, the project domain (or deployment URL) is used; locally, the address people visit is used. |

## Storage

- **Default:** JSON files in `data/` (or `DATA_DIR`).
- **Redis:** set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`) to store rooms in Upstash Redis instead. Use this on hosts without a persistent disk.

## Email

Any SMTP service works. For Resend: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=resend`, `SMTP_PASS=<api key>`, `MAIL_FROM=Secret Santa <santa@yourdomain>`, using a domain verified in Resend. Large invite lists go through Resend's batch API automatically. Each room can send at most 150 emails a day and 500 in total (`EMAIL_DAILY_CAP`, `EMAIL_TOTAL_CAP`).

## Docker

```bash
docker build -t secret-santa .
docker run -p 3000:3000 --env-file .env -v santa-data:/app/data secret-santa
```

## Upgrading from the single-event version

On first start, an old `data/db.json` (or the `secret-santa:db` key in Redis) is moved into a new room, using the old `.env` event settings. The original file is kept as `db.json.migrated`. Open `/platform` to find the room, open its console, and use **Participants → Manage → Make co-organiser** to make yourself its organiser.
