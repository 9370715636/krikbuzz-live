# Krikbuzz Live

A mobile-first real-time cricket match centre with ball-by-ball updates, gapless reconnect replay, over predictions, a live leaderboard, moderated fan chat, grounded AI commentary & innings summaries, **Ask the Match** Q&A, wicket push notifications, an offline scorecard PWA, and voice questions.

- **Live app:** <https://krikbuzz-live-3k27.onrender.com>
- **Repository:** <https://github.com/9370715636/krikbuzz-live>
- **Quick links:** [Setup](#setup) · [Test Logins](#test-logins) · [Results](#verification-results) · [ARCHITECTURE.md](ARCHITECTURE.md) · [docs/API.md](docs/API.md) · [docs/DEPLOY.md](docs/DEPLOY.md) · [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md)

---

## Why This Design (Key Engineering Highlights)

- **Zero-gap reconnect replay:** Every delivery gets a monotonic per-match `seq` that never resets across looping games. On `/ws?matchId=<id>&since=<seq>`, the server registers the socket in `waiting` mode *before* querying the DB, sends missed balls + `replay_complete`, then drains queued live messages skipping `seq <= lastSent`.
- **Single source of truth for scoring:** Both server and browser reduce stored balls through the same pure reducer ([shared/scoring.ts](shared/scoring.ts)). Scoreboard totals, overs (legal balls only), extras, strike rotation, run-outs, maidens, and fall of wickets can never drift from persisted deliveries.
- **Race-free prediction locking:** Storing a ball locks the match row `FOR UPDATE`, while submitting a prediction locks it `FOR SHARE`. A DB `UNIQUE (match_id, user_id, game, innings, over_no)` constraint and `CHECK` rule enforce one valid pick per fan per over independently of application code.
- **Grounded, non-blocking AI:** The LLM is never the source of a cricket statistic. Commentary runs asynchronously after publish and is validated word-by-word (including number words, names, roles, and dismissal types). **Ask the Match** uses the LLM only as an intent classifier; deterministic backend code computes every number from stored balls. Invalid/late/over-budget outputs fall back to labelled `template` text.
- **Scale-ready building blocks:** In-process bus locally, or Redis Pub/Sub (`REDIS_URL`) + Postgres runner lease (`leases` table, `8 s` TTL) + `2 s` DB repair poll across multiple instances.

---

## Feature & Evaluation Status

| Area | Status | Notes |
|---|---|---|
| **M1 — Auth & roles** | ✅ Verified | `scrypt` hashes (`N=16384, r=8, p=5`), HMAC HS256 JWT with password-change stamp, `fan` / `admin` enforced server-side (`POST /api/matches/:id/simulate` is admin-only), duplicate-email check before AI moderation, bounded lockout map. |
| **M2 — Live feed & scorecard** | ✅ Verified | Monotonic `seq`, PK `(match_id, seq)`, exact legal-ball overs, wides/no-balls/byes/leg-byes, run rates, innings transitions, looping `demo` match. Verified by 200 seeded games + independent recount contract test. |
| **M3 — Realtime WebSocket & replay** | ✅ Verified | Zero loss/dup/reorder verified locally (`50` clients, `max 8 ms` receipt, `5 ms` spread) **and live on Render + Singapore Postgres** (`50` clients, `800/800` deliveries, `0` missed/dup/reordered, `max 136 ms` spread, `208 ms` above fastest, `2006 ms` max ball gap). |
| **M4 — Predictions & leaderboard** | ✅ Verified | Buckets `0-5`, `6-10`, `11+`, locked at first ball, `10 / 3 / 0` scoring, atomic DB updates, voided unbowled overs, cumulative leaderboard with deterministic tie-breaks. |
| **M5 — Fan chat & moderation** | ✅ Verified | Realtime broadcast, `5 / 10 s` sliding window (blocked attempts count), English + Hindi/Hinglish/Devanagari + homoglyph/leet rules + optional LLM check returning HTTP `422`. Falls back to rules if LLM times out (`2500 ms`) or hits quota. |
| **M6a — AI commentary** | ✅ Implemented *(batched)* | Never blocks the live feed; every line checked against ball facts. Intentionally batches 3–6 balls every `6 s` and skips when unwatched or over budget to respect free-tier quotas, filling remaining balls with labelled `template` lines. |
| **M6b — Ask the Match** | ✅ Verified | Fixed intent list (`21` intents + `refuse`), injection/off-topic/stranger-name/prediction blocking, deterministic calculation from stored balls. Live Gemini verified (`top_scorer`, grounded). |
| **M7 — Product quality / UX / a11y** | ✅ Code complete | Mobile-first (`320px`+) with scrollable scorecard/chart regions, container queries, zoom-safe `clamp()` score, mobile signed-in bar, password show/hide toggle, sign-out confirmation + status toast, Ask char counter, loading/empty/error/offline states, `<dialog>` focus restoration, roving-tabindex tabs, polite screen-reader announcer, IME-safe chat submit. Manual NVDA/VoiceOver/TalkBack & real-device checks not yet run. |
| **G1 — Redis multi-instance scaling** | ✅ Implemented | `bus.ts` (Pub/Sub + echo suppression + null guard), `rate-limit.ts` (Redis sorted-set sliding window), DB runner lease, `2 s` DB gap repair. Tested via `tests/helpers/mini-redis.ts`; live Postgres+Redis failover (`tests/load/two-instances.ts`) not run in this environment. |
| **G2 — AI innings summaries** | ✅ Verified | 3 grounded highlights saved and broadcast on innings completion, labelled `ai` or `template`. Live Gemini verified (`ai` accepted in `875 ms`). |
| **Bonus — Wicket push alerts** | ✅ Implemented | VAPID keys, HTTPS host allowlist (SSRF protection), ownership check (`403` cross-user hijack protection + client rotation on shared browser), `20/min` rate limit, dead-subscription cleanup. Real mobile HTTPS push not manually verified yet. |
| **Bonus — Offline PWA scorecard** | ✅ Implemented | Service worker (`web/public/sw.js`) caches only public score GETs + `localStorage` snapshot of the last 60 balls. Real mobile install test not manually verified yet. |
| **Bonus — Voice "Ask the Match"** | ✅ Implemented | Web Speech API (`en-IN`) input + optional speech synthesis with graceful fallback when unsupported or mic denied. Real mobile mic test not manually verified yet. |

---

## Verification Results

### Local checks (Node.js >= 22.18, embedded PGlite / `memory://`)

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ Passed (`strict`, `noUncheckedIndexedAccess`, `0` `any`/`@ts-ignore` in prod code) |
| `npm run test:unit` | ✅ **19/19 files, 679/679 passed** |
| `npm run test:contract` | ✅ **9/9 files, 85 passed, 1 skipped** (`external`-only check) |
| `npm run build` | ✅ Passed (`dist/web`: `286.06 kB` JS / `89.18 kB` gzip, `30.83 kB` CSS / `6.95 kB` gzip) |
| `npm audit --json` | ✅ **0 vulnerabilities** across 213 packages |
| `node tests/load/fanout.ts --url http://127.0.0.1:3199 --clients 50 --seconds 25` | ✅ **PASS** — `500/500` deliveries, `0` missed/dup/reordered, `20` reconnects, `p50 3 / p95 6 / p99 8 / max 8 ms`, viewer spread `max 5 ms`, avg `573 bytes/ball` |
| `node tests/live/ai-live.ts summary moderation ask --only="butchered\|dangerous"` | ✅ **3/3 HTTP 200** (`gemini-3.5-flash-lite`) — summary `ai` `875 ms`; ask `top_scorer` `3678 ms` (grounded); moderation valid JSON `4605 ms` *(over `2500 ms` app timeout → rules fallback)* |

### Live deployment check (`https://krikbuzz-live-3k27.onrender.com`, Render Singapore + Supabase Singapore)

- `GET /api/health` → `200 { "status": "ok" }`
- `node tests/load/fanout.ts --url https://krikbuzz-live-3k27.onrender.com --clients 50 --seconds 30` (2026-12-27):
  - **Result:** ✅ **PASS** — `balls 1333..1348` (`16` bowled, `800` deliveries expected)
  - **Reliability:** **`0` missed, `0` duplicated, `0` reordered**, `20` reconnects (all succeeded), avg `578 bytes/ball`
  - **Latency:** `ball.ts` to receipt `p50 1151 / p95 1332 / p99 1335 / max 1335 ms` *(fastest `1127 ms` clock offset → `max 208 ms` above fastest)*; **first-to-last viewer spread `p50 20 / p95 136 / p99 136 / max 136 ms`**; **longest ball gap `2006 ms`**
- **Optimization win (before → after):** Initially Supabase sat in Ireland while Render ran in Singapore (`4343 ms` max viewer spread, `3296 ms` max ball gap, 1 failed reconnect). Co-locating Supabase in **Singapore** (`ap-southeast-1`) with `BALL_INTERVAL_MS=2000` cut viewer spread by **94%** (`4343 → 277 ms`, `p50 358 → 21 ms`) and dropped ball gap to `2002 ms`.

---

## Setup

**Requirements:** Node.js `>= 22.18` (executes TypeScript directly with zero transpile step). Postgres and Redis are optional for local runs.

### 1. Run locally (embedded PGlite database)

```bash
npm ci
cp .env.example .env   # optional: runs out of the box with embedded DB + template AI text
npm run build
npm start
```

Open <http://localhost:3000>. For live-reload development:

```bash
npm run dev      # backend on :3000
npm run dev:web  # Vite dev server with /api and /ws proxy
```

> **Windows note:** When running without `DATABASE_URL`, stop `node server/src/index.ts` cleanly with `Ctrl+C` (abruptly killing PGlite can interrupt its checkpoint). Use real Postgres (`DATABASE_URL`) in production or `DATA_DIR=memory://` for throwaway dev sessions.

### 2. Run tests & load checks

```bash
npm run typecheck
npm run test:unit
npm run test:contract
npm run build

# 50-client WebSocket fan-out & reconnect replay test
node tests/load/fanout.ts --url http://localhost:3000 --clients 50 --seconds 40

# Live AI check (requires a key in .env; spends API quota)
node tests/live/ai-live.ts
```

### 3. Multi-instance Docker Compose (2 apps + Postgres + Redis + Caddy)

```bash
docker compose up --build
```

Open <http://localhost:8080>.

---

## Environment Variables ([`.env.example`](.env.example))

Copy `.env.example` to `.env`. **Never commit `.env`.**

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP and WebSocket port |
| `DATABASE_URL` | empty (PGlite) | PostgreSQL connection string (required for multi-instance & production) |
| `DATA_DIR` | `./data/pg` | Embedded PGlite directory (`memory://` for ephemeral) |
| `REDIS_URL` | empty (in-process) | Redis Pub/Sub & shared rate limiting across instances |
| `JWT_SECRET` | generated in DB | HS256 signing secret (use 32+ random chars in production) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | empty | Seeds/updates the single admin account (changing password revokes old admin sessions) |
| `BALL_INTERVAL_MS` | `2500` | Delay between deliveries (`100`–`3000`, capped at `2900` ms in runner) |
| `OVERS` | `20` | Overs per innings |
| `KEEP_GAMES` | `10` | Past demo games retained before pruning balls & summaries |
| `AUTO_START` | `1` | Starts the match runner on boot |
| `GROQ_API_KEY` / `GROQ_MODEL` | empty | Groq OpenAI-compatible provider (tried **first** if set) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | empty | Gemini OpenAI-compatible provider (`gemini-3.5-flash-lite` default) |
| `GEMINI_BACKUP_MODEL` | empty | Backup Gemini model on the same key (`gemini-3.1-flash-lite` default) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | empty | OpenRouter fallback (`openrouter/free` default) |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | empty | Custom OpenAI-compatible endpoint |
| `LLM_MAX_PER_MINUTE` / `LLM_MAX_PER_DAY` | provider free-tier guess | Per-instance AI budget split across commentary (55%), moderation (25%), ask (14%), summary (6%) |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | Contact URI for Web Push |
| `TRUST_PROXY` | `0` | Reverse proxy hops in front of Express (`1` on Render; verify with `X-Forwarded-For`) |

---

## Test Logins

- **Demo fan account:** `demo.fan@krikbuzz.test` (name: `Rakesh`, `role: "fan"`) — password: `KrikbuzzDemo#2026` *(or sign up directly on the site / via `POST /api/auth/signup` with `{ email, password, name }`; every signup receives `role: "fan"`, and any `role` in the request body is ignored).*
- **Admin account:** Intentionally kept out of the public repository (configured via `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables on Render). Changing `ADMIN_PASSWORD` invalidates prior admin tokens; credentials can be shared privately upon request.

---

## Required API & WebSocket Contract

Full specification, error codes, and WS close codes: [docs/API.md](docs/API.md).

| Method & Path | Auth | Response |
|---|---|---|
| `GET /api/health` | Public | `200 { "status": "ok" }` (`503` if `demo` stalled `> 30 s`) |
| `POST /api/auth/signup` | Public | `201 { "token", "user" }` (`{ email, password, name }`) |
| `POST /api/auth/login` | Public | `200 { "token", "user" }` (`{ email, password }`) |
| `GET /api/matches` | Public | `200 { "matches": [...] }` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `200 { "balls": [...] }` (streamed in pages of 500) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | JSON `"type": "ball"` with strictly increasing `"seq"` |
| `POST /api/matches/:id/predictions` | Bearer | `201 { "prediction" }` (`{ innings, over, bucket }`: `0-5`, `6-10`, `11+`) |
| `GET /api/matches/:id/leaderboard` | Public | `200 { "leaderboard": [...] }` |
| `POST /api/matches/:id/chat` | Bearer | `201 { "message" }` (`422` abusive, `429` over `5 / 10 s`) |
| `POST /api/matches/:id/ask` | Optional | `200 { "answer", "grounded", "intent" }` |
| `POST /api/matches/:id/simulate` | Admin | `200 { "status", "matchId", "intervalMs", "lastSeq" }` |

---

## Security & Hardening Summary

- **Auth & sessions:** `scrypt` per-user salted hashes behind a concurrency gate (`2` active / `120` queued), `timingSafeEqual` verification, uniform `401 bad_credentials` with decoy hash, password-change HMAC stamp inside JWTs, expired-first / LRU lockout eviction.
- **Data & input safety:** Parameterized SQL everywhere, `express.json({ limit: '16kb' })`, zero dangerous DOM sinks, `cleanText()` stripping control/bidi/ZWSP characters, reserved/mixed-script/abusive signup name blocking.
- **Push SSRF & ownership:** Strict HTTPS push-host allowlist (no port/creds), `user_id`/`match_id` scoped `DELETE`, `403` on cross-user `POST` endpoint conflict (client rotates once on shared browsers), `20/min` rate limit, bounded `strikes` map.
- **HTTP/WS headers & limits:** Strict CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, HSTS over TLS, `ws` `maxPayload: 1024`, `perMessageDeflate: false`, `200` sockets/IP cap, `1 MiB` backpressure drop, `25 s` ping/pong heartbeat.
- **Supply chain:** Non-root multi-stage `Dockerfile` (`USER node`), `0` npm audit vulnerabilities (`213` packages), `.env` ignored and absent from Git history.

---

## Known Limitations & What I'd Improve Next

1. **Always-on Render plan for guaranteed uptime:** Render and Supabase are now co-located in Singapore (live 50-client test passes with `max 277 ms` spread), though Render's free web plan still sleeps after 15 min without traffic. Use an always-on plan (`0.5c-512mb`) for zero-sleep availability.
2. **Add Groq ahead of Gemini for low-latency AI moderation:** Cold Gemini calls exceeded `AI_TIMEOUT_MS = 2500` (`4605 ms` observed), triggering regex fallback. Putting a fast provider first keeps contextual LLM moderation responsive.
3. **Horizontal scaling to 100k fans** (details in [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md)):
   - Shard & batch chat into ~500-fan rooms (chat's $O(n^2)$ fan-out breaks first around ~13k fans at 1% sending 1 msg/min).
   - Run 10–12 instances with `REDIS_URL`, cross-instance `isWatched()` state, and a shared Redis AI call budget.
   - Serve current-game state from memory, add 1 s CDN caching on public reads (`GET /matches/:id`, leaderboard), and maintain materialized running leaderboard totals.
4. **Operational polish:** Restore `.github/workflows/ci.yml` for automated GitHub Actions checks, pin `Dockerfile` base image digest, add structured JSON logs / metrics (`WS` count, ball lag, DB pool wait, AI latency) / admin audit logs, add rate limits on read endpoints, and add ESLint + coverage.
5. **Cloudflare/proxy WS note:** Unknown `matchId` returns WS close code `4404` after upgrade (matching contract tests), though some CDN proxies may normalize pre-live closes differently.

---

## AI Usage Log

### Runtime AI (in the application)
- **Client:** OpenAI-compatible HTTP client ([server/src/ai/llm.ts](server/src/ai/llm.ts)) trying configured providers in order: Groq → Gemini (+ backup model) → OpenRouter → custom endpoint.
- **Guardrails:** Fixed intent list for **Ask the Match** (code computes all stats); deterministic fact/number/name/role validation for **commentary** and **summaries**; rule-first + optional LLM moderation with timeout and `ai` / `template` labels.
- **Privacy & budgets:** Per-instance token buckets split calls across commentary (55%), moderation (25%), ask (14%), and summary (6%). Free-tier AI providers may retain prompts (chat messages and questions) under their terms — use a paid tier or no key if unacceptable.

### Development AI usage log
- **Tools used:** Claude, Antigravity, and ChatGPT.
- **How AI assisted:** Brainstorming architecture and edge cases (seq-based WebSocket replay, row-locking predictions, AI fact-validation rules), generating and tightening boilerplate/tests, performing security/performance audits, and drafting documentation.
- **What I owned and verified:** Reviewed diffs and trade-offs (e.g. push ownership vs. shared browsers, AI quota budgeting, cross-region DB RTT), ran `typecheck`, 679 unit tests, 85 contract tests, local & live 50-client `fanout.ts` checks, live Gemini verification, and deployed/debugged on Render + Postgres.
