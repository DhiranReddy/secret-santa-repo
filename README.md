# 🎅 Secret Santa

Secret Santa as a small service. Any team can create a **room**, invite people by email, and let the app run the draw, the reminders and the grand reveal.

## How it works

| Who | What they do |
|---|---|
| **Organiser** | Creates a room on the home page with their own details plus the team's event: team name, dates, budget and note. Gets a 6-character **room code**, and opens the **organiser console** at `/admin`. |
| **Organiser** | Invites people on the **Invites** page by pasting emails. Each person gets a personal join link by email, or a link to copy if email isn't set up. |
| **Participant** | Opens the invite link, or enters the room code on the home page, and signs up. Later they sign in with the room code, email and password. |
| **Everyone** | Picks a name during the picking window, sends anonymous hint messages, ticks *Gift ready*, and joins the grand reveal on exchange day. |
| **Platform owner** | Signs in at `/platform` with `ADMIN_USERNAME` and `ADMIN_PASSWORD`. Sees every room, opens any room's console, and deletes old rooms. |

Rooms are fully isolated: each has its own members, draw, messages and settings. The same email can join several rooms with separate accounts.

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
