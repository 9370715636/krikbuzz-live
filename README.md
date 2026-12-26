# Krikbuzz Live

A mobile-first live cricket match centre with ball-by-ball updates, over predictions, a live leaderboard, moderated fan chat, AI commentary, **Ask the Match** Q&A, innings summaries, wicket push notifications, an offline scorecard PWA, and voice questions.

**Live link:** *Not deployed yet — see [docs/DEPLOY.md](docs/DEPLOY.md) for Render and Docker deployment steps.*

---

## Features & Status

| Requirement | Status | Notes |
|---|---|---|
| **M1 — Auth & roles** | Implemented & tested | `scrypt` password hashes, HMAC-signed JWT with password-change stamp, `fan` / `admin` enforced server-side (`POST /api/matches/:id/simulate` is admin-only). |
| **M2 — Live feed & scorecard** | Implemented & tested | Monotonic `seq` per match in Postgres/PGlite; scorecard reduced from stored balls (`shared/scoring.ts`) on both server and browser. Always-live `demo` match loops forever (`<= 2.9 s` interval). |
| **M3 — Realtime WebSocket & replay** | Implemented & tested | `/ws?matchId=<id>&since=<seq>` registers clients in waiting mode before DB replay, drains queued live messages without gaps/duplicates/reorders, sends `replay_complete`. Heartbeat ping/pong and backpressure drops. |
| **M4 — Predictions & leaderboard** | Implemented & tested | Buckets `0-5`, `6-10`, `11+`. Locked inside the same DB row lock as `appendBall`, unique per `(match, user, game, innings, over)`, scored `10 / 3 / 0`, cumulative leaderboard. |
| **M5 — Fan chat & moderation** | Implemented & tested | Realtime broadcast, sliding-window rate limit (5 messages / 10 s per fan, blocked attempts count), English + Hindi/Hinglish/Devanagari rules + optional LLM moderation returning HTTP `422` when blocked. |
| **M6 — AI commentary & Ask the Match** | Implemented & tested | Commentary never blocks the live feed; every number/name/event is checked by code and falls back to `template` on timeout, budget limit, or validation failure. Ask computes every number deterministically from stored balls and refuses unanswerable questions. |
| **M7 — Product quality** | Implemented | Mobile-first responsive UI (`360px`+), loading/empty/error states, `<dialog>` modals, keyboard tab navigation, polite live region announcements. Screen readers (NVDA/VoiceOver/TalkBack) not yet manually tested. |
| **G1 — Multi-instance scaling (Redis)** | Implemented | Redis Pub/Sub bus (`bus.ts`), Redis sliding-window rate limiter (`rate-limit.ts`), DB-leased single bowler (`leases`), and 2 s DB gap-repair fallback. Needs a live Redis smoke test (`docker compose up --build`). |
| **G2 — AI innings summaries** | Implemented & tested | 3 grounded highlights saved and broadcast when an innings completes, labelled `ai` or `template`. |
| **Bonus — Wicket push notifications** | Implemented | VAPID keys, allowlisted push endpoints, concurrent fan-out with timeout and dead-subscription cleanup. Real browser push delivery not yet verified on a deployed HTTPS origin. |
| **Bonus — Offline PWA scorecard** | Implemented | Service worker (`web/public/sw.js`) + `localStorage` snapshot for the last known scorecard and recent balls. Only public score GETs are cached. |
| **Bonus — Voice "Ask the Match"** | Implemented | Web Speech API (`en-IN`) input/speech fallback when supported by the browser. Not yet manually tested on mobile hardware. |

> **AI quota note:** On free-tier API quotas, commentary batches balls (3–6 per call, every 6 s) and spends budget only while someone is watching. Once a minute/day share is exhausted, or if a provider fails or returns a fact mismatch, deterministic `template` lines are used and clearly labelled (`ai` vs `template`).

---

## Local Verification

Run on this codebase:

- `npm run typecheck` — passed
- `npm run test:unit` — **19/19 files, 679/679 passed**
- `npm run test:contract` — **9/9 files, 85 passed, 1 skipped**
- `npm run build` — passed (`dist/web`)
- `node tests/live/ai-live.ts summary moderation ask --only="butchered|dangerous"` — **3/3 HTTP 200** against `gemini-3.5-flash-lite` (summary: `ai` accepted in `875 ms`; ask: `top_scorer` in `3678 ms`, grounded; moderation: valid JSON in `4605 ms`, slower than the `2500 ms` app timeout so rules fallback kicked in on that call).

---

## Setup

**Requirements:** Node.js `>= 22.18` (runs TypeScript directly with no transpile step). Postgres and Redis are optional locally.

### 1. Install and run locally (embedded PGlite database)

```bash
npm ci
cp .env.example .env   # optional — works without any keys using embedded DB + template AI text
npm run build
npm start
```

Open <http://localhost:3000>.

For development with live reload:

```bash
npm run dev      # backend on :3000
npm run dev:web  # Vite dev server with proxy
```

### 2. Tests & load check

```bash
npm run typecheck
npm run test:unit
npm run test:contract
npm run build

# 50-client realtime fan-out & reconnect check (against a running server)
node tests/load/fanout.ts --url http://localhost:3000 --clients 50 --seconds 40

# Optional: test configured LLM provider live (spends API quota)
node tests/live/ai-live.ts
```

### 3. Docker Compose (2 app instances + Postgres + Redis + Caddy)

```bash
docker compose up --build
```

Open <http://localhost:8080>.

> **Windows note:** When running locally without `DATABASE_URL`, stop `node server/src/index.ts` cleanly with `Ctrl+C` (abruptly killing PGlite can interrupt its shutdown checkpoint). Use real Postgres (`DATABASE_URL`) in production or `DATA_DIR=memory://` for throwaway dev sessions.

---

## Environment Variables (`.env.example`)

Copy [`.env.example`](.env.example) to `.env`. Never commit `.env`.

| Variable | Default / Required | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP and WebSocket port |
| `DATABASE_URL` | empty (uses PGlite) | PostgreSQL connection string (required for multi-instance and production) |
| `DATA_DIR` | `./data/pg` | Directory for embedded PGlite database (`memory://` for ephemeral) |
| `REDIS_URL` | empty (in-process) | Redis URL for Pub/Sub fan-out and shared rate limiting across instances |
| `JWT_SECRET` | auto-generated in DB | Secret for signing HS256 JWTs (set 32+ random chars in production) |
| `ADMIN_EMAIL` | empty | Seeds/updates the single admin account (both email & password required) |
| `ADMIN_PASSWORD` | empty | Password for the admin account (changing it revokes old admin sessions) |
| `BALL_INTERVAL_MS` | `2500` | Delay between bowled balls (`<= 2900` ms for the always-live `demo` match) |
| `OVERS` | `20` | Overs per innings |
| `KEEP_GAMES` | `10` | Past demo games retained before pruning old balls/summaries |
| `AUTO_START` | `1` | Starts the match runner automatically on boot |
| `GROQ_API_KEY` / `GROQ_MODEL` | empty | Groq OpenAI-compatible provider (tried first if set) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | empty | Gemini OpenAI-compatible provider (`gemini-3.5-flash-lite` default) |
| `GEMINI_BACKUP_MODEL` | empty | Backup Gemini model on the same key (`gemini-3.1-flash-lite` default) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | empty | OpenRouter fallback (`openrouter/free` default) |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | empty | Any custom OpenAI-compatible endpoint |
| `LLM_MAX_PER_MINUTE` / `LLM_MAX_PER_DAY` | provider free-tier guess | Server-side AI call cap split across commentary (55%), moderation (25%), ask (14%), summary (6%) |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | Contact URI sent with Web Push requests |
| `TRUST_PROXY` | `0` | Reverse proxy hops in front of Express (`1` on typical PaaS hosts; verify after deploy) |

---

## Test Logins

- **Fan account:** Sign up directly on the site (or `POST /api/auth/signup` with `{ email, password, name }`). Every signup receives the `fan` role; any `role` field in the body is ignored.
- **Admin account:** Configured via `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` or your host environment. Changing `ADMIN_PASSWORD` automatically invalidates previous admin tokens. *(If sharing an evaluator admin login, add a dedicated non-personal test credential here after deployment — never commit production secrets.)*

---

## Required API & WebSocket Contract

Full reference: [docs/API.md](docs/API.md).

- `GET /api/health` → `{ "status": "ok" }` (`503` if `demo` has stalled `> 30 s`)
- `POST /api/auth/signup` / `POST /api/auth/login` → `{ "token", "user" }` (`Authorization: Bearer <token>`)
- `GET /api/matches` and `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → JSON messages with `"type": "ball"` and strictly increasing `"seq"`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }` (`422` when blocked, `429` over 5 msgs / 10 s)
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer", "grounded", "intent" }`
- `POST /api/matches/:id/simulate` (admin only)

---

## AI Usage Log

### Runtime AI in the app
- **Providers:** OpenAI-compatible client (`server/src/ai/llm.ts`) trying configured providers in order: Groq → Gemini (+ backup model) → OpenRouter → custom endpoint.
- **Guardrails:**
  - **Ask the Match** (`server/src/ai/ask.ts`): LLM only classifies into a fixed list of intents (or `refuse`); code calculates every number from stored balls.
  - **Commentary & Summaries** (`server/src/ai/commentary.ts`, `server/src/ai/summary.ts`): deterministic validator checks numbers (including number words), names, dismissal kinds, roles, and disallowed terms; any mismatch falls back to `template`.
  - **Moderation** (`server/src/ai/moderation.ts`): normalized rules (English, Hindi/Hinglish, Devanagari, homoglyphs, leet-speak) run first, followed by optional LLM check with timeout.
- **Budgets & privacy:** Per-instance token buckets split calls across commentary (55%), moderation (25%), ask (14%), and summary (6%). Free-tier providers may retain prompts (chat messages and questions) per their terms — disclose or use a paid tier/no key if required.

### Development AI usage log
- *(Update before submitting with the exact AI tools you used during development — e.g., what you generated or debugged with AI assistance, and what you reviewed/tested yourself.)*

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — system diagram, data model, and trade-offs (see also [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md))
- [docs/API.md](docs/API.md) — full HTTP & WebSocket contract and close/error codes
- [docs/DEPLOY.md](docs/DEPLOY.md) — Render Blueprint, proxy setup, free-tier caveats, and Docker Compose
- [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) — reconnect replay, hallucination guardrails, and 100k-fan bottlenecks
