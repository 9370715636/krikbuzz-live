# Architecture — Krikbuzz Live

One Node.js process serves the Express REST API, the WebSocket feed (`/ws`), and the built React PWA (`dist/web`). Persistent state lives in PostgreSQL (`DATABASE_URL`), or embedded PGlite (`DATA_DIR`) when `DATABASE_URL` is unset.

For additional details, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).

## System Diagram

```mermaid
flowchart LR
  R["Runner (bowls a ball)"] -->|"1. single DB tx"| DB[("Postgres / PGlite")]
  R -->|"2. publish"| B["Bus (in-process or Redis)"]
  B --> H["Hub (WebSocket fan-out)"]
  H --> F["Fans (React PWA)"]
  R -->|"3. async post-publish"| L["Predictions, Commentary, Summary, Push"]
  L --> DB
  L --> B
  F -->|"HTTP API"| A["Express API routes"]
  A --> DB
  A -->|"chat events"| B
```

## Path of a Ball

1. **Compute:** `server/src/engine/simulate.ts` derives the next delivery from current match state.
2. **Store:** `appendBall` locks the match row (`FOR UPDATE`), verifies `ball.seq === last_seq + 1`, inserts into `balls` (`PRIMARY KEY (match_id, seq)`), and updates `matches.last_seq` / `current_game` in one transaction.
3. **Publish:** Only committed balls are published to the bus so reconnecting fans can always replay any ball they saw live.
4. **Post-publish work:** Prediction scoring, AI commentary, innings summaries, and wicket push notifications run asynchronously after publish so slow downstream services never delay the next ball.

## Data Model (`server/src/db/schema.sql`)

All 9 tables are created idempotently on boot:

| Table | Primary Key / Constraints | Purpose |
|---|---|---|
| `settings` | `key` | Shared auto-generated keys (`jwt_secret`, `vapid`) across instances |
| `users` | `id`, `UNIQUE(email)`, `CHECK(role IN ('fan','admin'))` | Accounts, `scrypt` password hashes, and roles |
| `matches` | `id` | Match metadata, `current_game`, `last_seq`, status, and ball interval |
| `balls` | `(match_id, seq)`, `FK(match_id -> matches)` | Append-only ball history, JSON payload, commentary, and source (`ai` / `template`) |
| `predictions` | `id`, `UNIQUE(match_id, user_id, game, innings, over_no)`, `CHECK(bucket)` | Over predictions, lock/settlement status, actual runs, and points (`10 / 3 / 0`) |
| `chat_messages` | `id`, `FK(match_id -> matches, user_id -> users)` | Accepted fan chat messages (indexed by `(match_id, id DESC)`) |
| `innings_summaries` | `(match_id, game, innings)`, `FK(match_id -> matches)` | End-of-innings summary with 3 highlights and source tag |
| `push_subscriptions` | `endpoint`, `FK(match_id -> matches, user_id -> users)` | Web Push subscriptions for wicket alerts |
| `leases` | `name` | Leader election lease (`8 s` TTL, renewed every `1 s`) ensuring one bowler across instances |

## Key Design Decisions & Trade-offs

- **Monotonic `seq` as the backbone:** Sequence numbers never reset across looping `demo` games, driving reconnect replay, ordering, deduplication, and gap detection.
- **Derived scorecard (not stored):** Both server and browser reduce stored balls through `shared/scoring.ts`, preventing drift between ball history and scoreboard totals.
- **Race-free reconnect handoff:** `/ws?matchId=<id>&since=<seq>` registers each client in `waiting` mode *before* querying the DB, sends missed balls + `replay_complete`, then drains queued live messages skipping `seq <= lastSent`.
- **Single bowler across instances:** A Postgres lease picks one active runner, and `appendBall`'s `seq === last_seq + 1` check still blocks a duplicate bowler even during lease transitions.
- **Best-effort Redis:** Pub/Sub reduces latency across instances, while a `2 s` DB repair poll ensures no ball is permanently lost if Redis drops messages; rate limiting falls back to per-instance memory.
- **Race-free prediction locking:** Storing a ball locks the match row `FOR UPDATE`, and submitting a prediction locks it `FOR SHARE`, preventing predictions from slipping in after an over starts.
- **Grounded, non-blocking AI:** Ask-the-Match uses the LLM only for intent selection and computes numbers in code; commentary and summaries are fact-checked against ball/match facts before display, with deterministic `template` fallbacks and per-purpose call budgets.

## Known Trade-offs & Scaling Limits (100k Fans)

See [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) for full measurements and calculations:

- **Chat fan-out breaks first (~13k fans at 1% sending 1 msg/min)** because broadcast cost grows with $O(n^2)$. Fix: shard chat into rooms (~500 fans) and batch sends per second.
- **Single-process ball fan-out (~27k fans):** Beyond that, latency exceeds 1 s and memory/egress dominate. Fix: run 10–12 instances with Redis Pub/Sub (already supported via `REDIS_URL`).
- **Reconnect / reload storms:** Cache public reads (`GET /api/matches/:id`, leaderboard) briefly at the CDN and serve the current game from memory.
- **Production-scale backlog (beyond single instance):** Cross-instance `isWatched()` state, shared Redis AI call budget, short CDN/edge caching on public reads, materialized leaderboard totals, structured logs/metrics, and admin audit trail. *(Push ownership checks, rate limits, DB indexes, `chat_messages` pruning, and bounded `lockedUntil` eviction are already implemented.)*
