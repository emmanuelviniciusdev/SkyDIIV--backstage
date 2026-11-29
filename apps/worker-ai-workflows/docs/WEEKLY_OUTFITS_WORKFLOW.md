# Generate Weekly Outfits Workflow

This document describes the **generate-weekly-outfits** workflow end to end: how it is triggered, what each durable step does, which external services it touches, and how it integrates with the SkyDIIV web app.

---

## Overview

The **generate-weekly-outfits** workflow produces a full week of AI-curated outfit suggestions (Sunday through Saturday) for a single user. Given a `userId` and optional `weekStart`, it:

1. Selects clothing items from the user's existing wardrobe using a language model
2. Persists the outfits with creative-board layout positions on `outfit_items`
3. Generates a board-position PNG thumbnail per outfit (CF Images → R2 → `outfits.image_url`)
4. Invalidates the web app's cache and sets an unread notification

**Hosted in:** `worker-ai-workflows` (workflow worker)  
**Endpoint:** `POST /generate-weekly-outfits`  
**Payload:** `{ "userId": "<uuid>", "weekStart": "<YYYY-MM-DD>" }` — `weekStart` is the UTC Sunday of the target week. SkyDIIV web 2.3.0 `POST /api/weekly-outfits` and the Sunday scheduler both send it. When omitted, the workflow uses the current UTC Sunday.

The workflow operates on **one user at a time**. In production it is typically invoked by `worker-scheduler`, which queries eligible users and dispatches one message per user through a message queue — but it can also be triggered ad hoc by POSTing directly to the endpoint (see [Triggering and Scheduling](#triggering-and-scheduling)).

---

## End-to-End Architecture

```mermaid
graph TD
    CRON["Scheduled job\n(configured externally)"]
    SCHED["worker-scheduler"]
    DB0["Database\n(weekly_outfit_preferences)"]
    MQ["Message queue\n(one message per user)"]
    WORKER["worker-ai-workflows\n(POST /generate-weekly-outfits)"]
    WF["Durable workflow\nretryable steps"]

    CRON --> SCHED
    SCHED --> DB0
    SCHED --> MQ
    MQ --> WORKER
    WORKER --> WF

    WF --> S1["Step 1: build-prompt"]
    S1 --> DB1["Database\n(read preferences + wardrobe)"]
    S1 --> WX["Weather API\n(7-day forecast)"]

    S1 --> S2["Step 2: execute-prompt"]
    S2 --> LLM["LLM"]
    S2 --> LLMLOG["Database\n(llm_interactions audit log)"]

    S2 --> S3["Step 3: save-outfits"]
    S3 --> DB2["Database\n(write outfits + board layout)"]

    S3 --> S4["Step 4: generate-image\n(per outfit)"]
    S4 --> CFI["CF Images"]
    S4 --> R2["R2 object storage"]
    S4 --> DB3["Database\n(update image_url)"]

    S4 --> S5["Step 5: invalidate-weekly-outfits-cache"]
    S5 --> CACHE1["Cache\ninvalidate outfit list"]

    S5 --> S6["Step 6: set-weekly-outfits-notification"]
    S6 --> CACHE2["Cache\nset unread notification"]
```

### Component roles

| Component | Repository path | Role |
|---|---|---|
| `worker-scheduler` | `apps/worker-scheduler/` | Optional upstream dispatcher; queries eligible users and publishes messages to the queue |
| `worker-ai-workflows` | `apps/worker-ai-workflows/` | Hosts the durable workflow and all step implementations |
| SkyDIIV web app | _(separate repo)_ | Reads outfits from the database (via cached API); consumes notification keys from the cache |

---

## Triggering and Scheduling

The workflow itself only requires a signed `POST /generate-weekly-outfits` with a `userId`. `weekStart` is optional for ad-hoc runs. How and when those requests are produced is configured outside this worker.

### Scheduled dispatch (via worker-scheduler)

In the current setup, `worker-scheduler` acts as the bulk entry point:

1. An external **scheduled job** calls a weekday endpoint on the worker-scheduler (today: `POST /schedule/every-sunday`).
2. The scheduler verifies the request signature, resolves the flow registered for that weekday, and runs `weeklyOutfitsFlow`.
3. The flow queries users with outfit preferences, keeps those whose wardrobe meets the SkyDIIV web 2.3.0 minimum, and publishes one queue message per remaining user (`{ userId, weekStart }`) to the workflow endpoint. `weekStart` is the UTC Sunday of the week the scheduler dispatched, so a delayed QStash delivery still generates that week.

The weekday, schedule expression, and endpoint are configured in the external scheduler and the scheduler's flow registry — not in this workflow. Changing the schedule does not require changes to `generate-weekly-outfits`.

### Eligible users

The scheduler selects users from `weekly_outfit_preferences` where both `location` and `routine_description` are non-null and non-empty. A row in this table is the opt-in signal for weekly generation.

Before any QStash publish, the scheduler also requires the SkyDIIV web 2.3.0 wardrobe minimum: at least 4 tops, 2 bottoms, and 1 footwear. Counts use `domains.source` (`top`, `bottom`, `footwear`), not the domain display name. Outerwear, dresses, and accessories do not count. A user below that minimum is not published to `POST /generate-weekly-outfits`. Users who meet both the preferences rule and the wardrobe minimum are still published.

`worker-outbox-events` keeps forwarding a `generate-weekly-outfits` outbox payload that the web app has already published (`{ userId, weekStart }` from SkyDIIV web 2.3.0 `POST /api/weekly-outfits`). The workflow itself does not re-check the wardrobe minimum; it still runs for every message it receives.

The per-user workflow additionally requires:
- At least one clothing item in the user's wardrobe
- A preferences row (re-checked in step 1)

### Message dispatch

```26:49:apps/worker-scheduler/src/flows/weekly-outfits.flow.ts
export async function dispatchUsersToWorkflow(
  users: EligibleUser[],
  weekStart: string = getCurrentWeekStartDate(),
): Promise<number> {
  // ...
  const messages = batch.map((user) => ({
    url: workerUrl,
    body: { userId: user.userId, weekStart } satisfies GenerateWeeklyOutfitsPayload,
    headers: { "Content-Type": "application/json" },
  }))
  await client.batchJSON(messages)
  // ...
}
```

- Messages are batched in groups of **100** (queue provider limit)
- `WORKER_AI_WORKFLOWS_URL` on `worker-scheduler` must be this worker's origin (no path); the scheduler appends `/generate-weekly-outfits`

### Manual / ad-hoc trigger

For local development or debugging, POST directly to the workflow endpoint (requires signed requests in production; expose the local worker via a tunnel and set `WORKER_AI_WORKFLOWS_URL` for callback routing):

```bash
curl -X POST https://<worker-origin>/generate-weekly-outfits \
  -H "Content-Type: application/json" \
  -d '{"userId": "<USER_ID>", "weekStart": "2026-06-07"}'
```

---

## Workflow Definition

**Source:** `src/workflows/generate-weekly-outfits/workflow.ts`  
**Registration:** `src/workflows/index.ts` under key `"generate-weekly-outfits"`

Each step is wrapped in `context.run("<step-name>", …)`, making it a **durable workflow step**. If a step fails, only that step is retried on the next invocation — completed steps are not re-executed.

At the start of every run, `resetDbClients()` clears the database connection singletons so they pick up environment bindings injected in `src/index.ts`.

### Week start date

The target week is always anchored to **Sunday UTC** (`YYYY-MM-DD`), matching SkyDIIV web 2.3.0 `getWeekStartKey()`.

When `weekStart` is present on the payload it is used as-is. It must be `YYYY-MM-DD` and a Sunday in UTC; otherwise the run fails before any durable step. When `weekStart` is absent (ad-hoc POSTs), the workflow uses the current UTC Sunday.

That date is the forecast start, `weekly_outfits.week_start_date`, and the Redis cache key `weekly-outfits:{userId}:{weekStart}`.

Stamping `weekStart` on the enqueue (web outbox or Sunday scheduler) keeps a delayed run on the week it was queued for instead of sliding to the Sunday of “now”.

Re-running for the same `weekStart` regenerates that **entire week** (Sunday–Saturday), not just remaining days.

---

## Step-by-Step Reference

### Step 1 — `build-prompt`

**Source:** `src/workflows/generate-weekly-outfits/steps/build-prompt.ts`

Loads all inputs needed for the language model call:

| Input | Source | Notes |
|---|---|---|
| User locale | `app_preferences` + `domains` | Resolved via `resolveUserLocale()`; used for weather_summary DB storage and locale-specific fallbacks |
| User preferences | `weekly_outfit_preferences` | `location`, `routine_description` |
| Wardrobe items | `clothing_items` + `clothing_item_colors` + `domains` | ID, title, catalog colors, catalog size (`id_size`), optional `image_url`, piece type and subtype (type/subtype/colors/size always in en-US) |
| Weather forecast | Weather API | 7 days from week start; geocoded from `location`; formatted in pt-BR for the prompt |

**Parallel fetches:** locale, preferences, and wardrobe are loaded concurrently.

**Hard failures (workflow aborts):**
- No preferences row for the user
- Empty wardrobe (zero clothing items)

**Soft failures (workflow continues):**
- Weather API unavailable → prompt is built with an empty forecast block; weather summaries for database storage will be empty for those days

**Outputs passed to later steps:**

| Field | Purpose |
|---|---|
| `locale` | Resolved user locale (`pt-BR`, `es-PE`, `en-US`) |
| `prompt` | Full localized prompt string for the language model |
| `weeklyOutfitPreferencesId` | FK for `weekly_outfits` inserts |
| `location` | Preferences location in effect for this run; snapshotted onto each `weekly_outfits` row |
| `weekStartDate` | Sunday ISO date (`YYYY-MM-DD`) |
| `dayWeatherByWeekday` | Map of English weekday → structured weather data for the database (summary + temperature fields) |
| `wardrobeImageMap` | clothing item ID → public image URL (pieces with images only); used by step 4 |
| `validClothingItemIds` | All wardrobe IDs; used to filter invalid model output in step 3 |

---

### Step 2 — `execute-prompt`

**Source:** `src/workflows/generate-weekly-outfits/steps/execute-prompt.ts`

1. Calls the configured language model (temperature `0.2`)
2. Parses the response as JSON and validates its structure
3. Logs the interaction to `llm_interactions` (success or error)

**Expected model output schema:**

```json
[
  { "weekday": "sunday",    "clothing_piece_ids": ["id1", "id2"] },
  { "weekday": "monday",    "clothing_piece_ids": ["id3", "id4"] },
  ...
  { "weekday": "saturday",  "clothing_piece_ids": ["id5"] }
]
```

- `weekday` must be a lowercase English day name (`sunday` … `saturday`)
- The prompt requires **exactly 7 elements**, one per day
- Markdown code fences are stripped before parsing if the model includes them despite instructions

**Hard failures:**
- Language model API error
- Response is not valid JSON
- Response fails schema validation

Interaction logging is wrapped in `safeLog()` — a logging failure never crashes the workflow.

---

### Step 3 — `save-outfits`

**Source:** `src/workflows/generate-weekly-outfits/steps/save-outfits.ts`  
**Repository:** `src/lib/db/weekly-outfits.repository.ts`

Persists outfit suggestions atomically and idempotently.

**Pre-save sanitization:** Any clothing item ID returned by the model that is not in `validClothingItemIds` is dropped with a warning. This prevents foreign-key violations from invalid IDs.

**Idempotency:** For a given `userId` (week-independent replacement of AI outfits):
1. New outfit UUIDs are allocated up front for valid suggestions
2. Inside a single database transaction:
   - This user's prior `outfits` with `type = 'AI_GENERATED'` whose IDs are **not** in the new set are deleted (`user_id` + `NOT IN ${sql(newIds)}` — not filtered by week, so a late / out-of-date run still clears stale data; no pre-SELECT on the write connection; cascades to `outfit_items` and `weekly_outfits`). `RETURNING id` captures deleted IDs. Non-AI outfits are left untouched.
   - New `outfits`, `outfit_items` (with creative-board layout columns), and `weekly_outfits` rows are inserted (`outfits.image_url` is NULL until step 4)
3. Prior R2 thumbnails for deleted IDs are best-effort removed after commit (`outfits/{id}.png` and legacy `.jpg`)

**Creative-board layout:** Each `outfit_items` row is written with `pos_x`, `pos_y`, `width`, `height`, and `z_index` from `buildOutfitCollageLayout` in `src/lib/outfits/board-layout.ts` (`rotation` is always `0` — CF Images does not apply rotation when compositing thumbnails). Pieces are arranged as a flat-lay outfit collage by garment type (tops upper-center, bottoms below with overlap, footwear lower, outerwear behind, accessories on top) on the **1600×1600** creative-board canvas.

**Records created per valid suggestion:**

| Table | Key fields |
|---|---|
| `outfits` | `type = 'AI_GENERATED'`, title `Weekly AI Outfit — {Weekday}`, `created_by = 'worker-ai-workflows'` |
| `outfit_items` | One row per selected clothing item + board layout columns |
| `weekly_outfits` | Links outfit to preferences, week, day (`0`=Sun … `6`=Sat), weather summary, temperature fields, and sealed generation-time `location` |

Suggestions with unknown weekdays or zero clothing pieces after sanitization are skipped with a warning.

**Output:** Array of `SavedOutfitRef` objects (`outfitId`, `weekday`, `clothingPieceIds`, `layout`) passed to step 4.

---

### Step 4 — `generate-image-{outfitId}` (one step per outfit)

**Source:** `src/workflows/generate-weekly-outfits/steps/generate-images.ts`

Each saved outfit gets its own durable workflow step so every image compositing call runs in a **fresh worker invocation** with a fresh CPU budget. Thumbnails run **before** cache invalidation so the web app does not cache `image_url: null`.

**Per-outfit flow:**

1. Resolve piece image URLs from `wardrobeImageMap` using the saved board layout (z-order)
2. Fetch images concurrently; individual fetch failures are dropped
3. Compute a padded export crop from the layout (same padding as the creative board) and scale so the longest side is ≤ **800px**
4. Build a transparent PNG collage via Cloudflare Images, drawing each piece at its scaled board position (`fit: contain`)
5. Upload to R2 at `outfits/{outfitId}.png` with metadata `{ userid: userId }`
6. Update `outfits.image_url` in the database

**Image pipeline batching:** Cloudflare Images caps a single pipeline at 10 operations. Overlays are drawn in batches of 3 (`DRAWS_PER_BATCH`) across multiple pipeline executions.

**Outcomes:**

| Result | Behavior |
|---|---|
| No piece images / all fetches fail | Step returns `false`; workflow continues |
| Composite + upload succeed | Step returns `true`; `outfits.image_url` updated |
| Unexpected error (storage, image service, database) | Step throws; the workflow engine retries that step |

---

### Step 5 — `invalidate-weekly-outfits-cache`

**Source:** `src/workflows/generate-weekly-outfits/steps/invalidate-weekly-outfits-cache.ts`  
**Cache module:** `src/lib/cache/weekly-outfits-cache.ts`

Deletes the cache key used by the SkyDIIV web app's weekly outfits API:

```
weekly-outfits:{userId}:{weekStartDate}
```

**Non-fatal:** If the cache is unavailable or not configured, a warning is logged and the workflow continues.

---

### Step 6 — `set-weekly-outfits-notification`

**Source:** `src/workflows/generate-weekly-outfits/steps/set-weekly-outfits-notification.ts`  
**Cache module:** `src/lib/cache/notification-cache.ts`

Sets an unread notification flag in the cache:

```
Key:   notification--new-weekly-outfits--{userId}
Value: {"updatedAt":"<ISO timestamp>"}
```

**Non-fatal:** Same graceful-degradation behavior as cache invalidation.

---

## LLM Prompt Design

**Template:** `src/lib/i18n/prompts/weekly-outfits.ts` (single pt-BR template)  
**Builder:** `src/lib/prompt/builder.ts` → delegates to i18n  
**Locale resolution:** `src/lib/i18n/resolve-user-locale.ts` (reads `app_preferences.language_id`)

The prompt is **always written in Brazilian Portuguese (pt-BR)**, regardless of the user's locale. Since the output is structured JSON (not natural-language prose), no output-language directive is needed. Item titles may be in the user's language; types, subtypes, catalog colors, and catalog sizes are always in English (en-US).

### Input sections

1. **Guarda-roupa (wardrobe)** — one line per item, always in pt-BR format:
   ```
   ID:{id} | TÍTULO:{title} | TIPO:{pieceType} | SUBTIPO:{pieceSubtype} | CORES:{color1, color2, …} | TAMANHO:{size}
   ```
   `TIPO`, `SUBTIPO`, `CORES`, and `TAMANHO` are catalog domain names in English (en-US). `TÍTULO` may be in the user's language.
2. **Resumo por tipo** — piece count grouped by type and subtype, sorted by frequency, e.g.:
   ```
   - Top: 8 peças → T-Shirt (5), Shirt (3)
   - Bottom: 5 peças → Jeans (3), Shorts (2)
   Total: 13 peças
   ```
   Helps the model build balanced outfits across categories throughout the week.
3. **Preferências do usuário** — free-text `routine_description`
4. **Previsão meteorológica** — 7-day forecast formatted in pt-BR (weekday names and weather descriptions)

### Selection rules (highlights)

- Use **only** IDs from the provided wardrobe
- Use piece **type and subtype** (English en-US values) to build balanced outfits (e.g. pair a Bottom with a Top)
- Use the **type summary** to ensure category balance across the week
- Consider weather, catalog colors, user preferences, and day-to-day variety
- Do not translate or interpret item titles
- Prioritize thermal comfort (cold/hot/rainy day heuristics)
- Do not invent pieces or IDs

### Output rules

- Raw JSON array only — no markdown, no code fences, no prose
- Exactly 7 entries, Sunday through Saturday

---

## Database Schema (tables touched)

| Table | Operation | Purpose |
|---|---|---|
| `app_preferences` | Read | User language preference (`language_id`) |
| `domains` | Read (join) | Language domain (`name`; `source` is always null for languages) |
| `weekly_outfit_preferences` | Read | User location and style/routine description |
| `clothing_items` | Read | Wardrobe items with titles, image URLs, `id_size`, and piece type/subtype FKs |
| `clothing_item_colors` | Read (join) | Catalog colors attached to each piece (`color_id` → `piece_color` domain) |
| `domains` | Read (join) | Piece type, subtype, color, and size names (`piece_type` / `piece_subtype` / `piece_color` / `piece_size`) |
| `outfits` | Write | One AI-generated outfit per day; `image_url` updated in step 4 |
| `outfit_items` | Write | Join table: outfit ↔ clothing item + creative-board layout columns |
| `weekly_outfits` | Write | Links outfit to week/day with weather summary and sealed generation-time location |
| `llm_interactions` | Write | Audit log of every language model call |

Reads of `weekly_outfit_preferences.location` / `routine_description`, `users` names, and `clothing_items.image_url` are decrypted before prompts, geocoding, and image fetches. `outfits.image_url`, `weekly_outfits.location`, and `llm_interactions.prompt` / `response` are ciphertext at rest. `outfits.title`, `clothing_items.title`, catalog color/size domain names, and `weekly_outfits.weather_summary` stay plaintext. Inserts leave `outfits.dek` set while `image_url` is null; the thumbnail update seals `image_url`. Each `weekly_outfits` insert snapshots the current preferences location and seals it with that row’s own DEK. See [FIELD_ENCRYPTION.md](./FIELD_ENCRYPTION.md).

### Key conventions

| Field | Value |
|---|---|
| `weekly_outfits.week_start_date` | Sunday of the target week (`YYYY-MM-DD`, UTC) |
| `weekly_outfits.day_of_week` | `0` (Sunday) through `6` (Saturday) |
| `outfits.type` | `'AI_GENERATED'` |
| `outfits.created_by` / `updated_by` | `'worker-ai-workflows'` |
| `outfit_items.pos_x/y`, `width`, `height`, `z_index` | Creative-board flat-lay collage layout (1600 canvas; by piece type). `rotation` always stored as `0` (CF Images does not apply it). |
| `weekly_outfits.weather_summary` | Localized string in the user's locale, e.g. `"Parcialmente nublado, máx. 27°C / mín. 21°C, chuva: 30%"` (pt-BR) |
| `weekly_outfits.weather_code` | WMO weather interpretation code from Open-Meteo (e.g. `0` = clear sky) |
| `weekly_outfits.min_temperature` | Minimum daily temperature from the forecast (°C, raw float from Open-Meteo) |
| `weekly_outfits.max_temperature` | Maximum daily temperature from the forecast (°C, raw float from Open-Meteo) |
| `weekly_outfits.unity_temperature` | Temperature unit symbol (`°C`) |
| `weekly_outfits.description_temperature` | Localized WMO weather code description, e.g. `"Céu limpo"` (pt-BR) |
| `weekly_outfits.location` | Preferences location at generation time, same plaintext on every day of the week. Ciphertext under that row’s `dek`. Empty preference location is stored as `NULL`. |

### Entity relationship (simplified)

```mermaid
erDiagram
    weekly_outfit_preferences ||--o{ weekly_outfits : ""
    weekly_outfits ||--|| outfits : ""
    outfits ||--o{ outfit_items : ""
    outfit_items }o--|| clothing_items : ""

    weekly_outfits {
        date week_start_date
        int day_of_week
        string location "sealed snapshot"
        string weather_summary "localized"
        int weather_code "WMO code"
        float min_temperature
        float max_temperature
        string unity_temperature
        string description_temperature "localized"
    }

    outfits {
        string type "AI_GENERATED"
        string image_url "R2 PNG thumbnail"
    }

    outfit_items {
        float pos_x
        float pos_y
        float width
        float height
        int z_index
        float rotation "always 0"
    }
```

---

## Web App Integration (cache)

These cache key formats **must stay in sync** with the SkyDIIV web app.

| Key pattern | Operation | When | Purpose |
|---|---|---|---|
| `weekly-outfits:{userId}:{weekStart}` | Delete | Step 5 | Bust cached weekly outfits API response |
| `notification--new-weekly-outfits--{userId}` | Set | Step 6 | Signal unread weekly outfits to the user |

---

## Configuration

Environment variable names required to run this workflow:

### Workflow worker secrets

Set via `wrangler secret put <KEY>` (production) or `.dev.vars` (local):

| Variable | Required | Used by |
|---|---|---|
| `DATABASE_URL` | ✅ | Read pool (SELECT queries) |
| `DATABASE_URL_UNPOOLED` | ✅ | Write pool (transactions) |
| `QSTASH_URL` | ✅ | Workflow callback routing |
| `QSTASH_TOKEN` | ✅ | Workflow orchestration |
| `QSTASH_CURRENT_SIGNING_KEY` | ✅ | Request verification |
| `QSTASH_NEXT_SIGNING_KEY` | ✅ | Key rotation |
| `WORKER_AI_WORKFLOWS_URL` | ✅ | Public worker origin (no path) |
| `GEMINI_API_KEY` | ✅ | Language model calls |
| `GEMINI_MODEL` | — | Model name override |
| `UPSTASH_REDIS_REST_URL` | ✅* | Cache + notifications |
| `UPSTASH_REDIS_REST_TOKEN` | ✅* | Cache + notifications |
| `R2_ACCOUNT_ID` | ✅ | R2 account (secret) |
| `R2_ACCESS_KEY_ID` | ✅ | R2 credentials (secret) |
| `R2_SECRET_ACCESS_KEY` | ✅ | R2 credentials (secret) |
| `R2_BUCKET` | ✅ | R2 bucket name (var) |
| `R2_PUBLIC_URL` | ✅ | Public URL prefix for uploaded thumbnails (var) |

\*Cache-related steps degrade gracefully when not configured.

Also required in `wrangler.toml`:

```toml
[images]
binding = "IMAGES"
```

GitHub environment **variables** (not secrets): `R2_BUCKET`, `R2_PUBLIC_URL` — synced into `[vars]` by CI.

### Scheduler worker secrets (separate deployable)

| Variable | Purpose |
|---|---|
| `WORKER_AI_WORKFLOWS_URL` | worker-scheduler origin → `{origin}/generate-weekly-outfits` |
| `QSTASH_TOKEN` | Publishing batch messages |
| `DATABASE_URL` | Query eligible users |

---

## Error Handling and Operational Behavior

### Failure modes by step

| Step | Fatal? | Notes |
|---|---|---|
| Missing `userId` in payload | ✅ Fatal | Throws before any step runs |
| Invalid `weekStart` in payload | ✅ Fatal | Present but not `YYYY-MM-DD` or not a Sunday in UTC |
| No preferences / empty wardrobe | ✅ Fatal | Step 1 throws |
| Weather API failure | ❌ Non-fatal | Continues without forecast data |
| Language model failure / bad JSON | ✅ Fatal | Step 2 throws; prior step not re-run on retry |
| Database save failure | ✅ Fatal | Transaction rolls back |
| Thumbnail generation (no piece images) | ❌ Non-fatal | Step returns `false`; continues |
| Thumbnail generation (CF Images / R2 / DB error) | ✅ Fatal | Step throws; retried by the workflow engine |
| Cache invalidation failure | ❌ Non-fatal | Warning logged |
| Notification set failure | ❌ Non-fatal | Warning logged |

### Idempotency

Safe to re-run for the same `userId` + week. The save step atomically replaces all outfits for that week.

### Logging

All steps emit structured JSON logs via `createLogger("<component>", userId)`. Log fields include step name, counts, latencies, and error messages.

---

## Security

- **No end-user authentication** on the workflow endpoint — it is an internal automation surface
- All workflow requests are **cryptographically signed** by the message queue and verified before any step executes
- `GET /` is the only unsigned endpoint (health check)
- `userId` comes from the verified request payload; the workflow never trusts client-supplied identity outside that envelope
- Database and storage credentials are worker secrets, never in source control

---

## Source File Map

```
apps/worker-ai-workflows/
├── src/
│   ├── index.ts                                          # Worker entry; env injection + routing
│   ├── workflows/
│   │   ├── index.ts                                      # Workflow registry
│   │   └── generate-weekly-outfits/
│   │       ├── workflow.ts                               # Workflow orchestration
│   │       └── steps/
│   │           ├── build-prompt.ts                       # Step 1
│   │           ├── execute-prompt.ts                     # Step 2
│   │           ├── save-outfits.ts                       # Step 3
│   │           ├── generate-images.ts                    # Step 4 (per outfit)
│   │           ├── invalidate-weekly-outfits-cache.ts    # Step 5
│   │           └── set-weekly-outfits-notification.ts    # Step 6
│   └── lib/
│       ├── db/                                           # Database repositories
│       ├── outfits/                                      # Creative-board layout helpers
│       ├── cf-images.ts                                  # Cloudflare Images binding
│       ├── storage/                                      # R2 upload/delete
│       ├── i18n/                                         # Locale resolution, prompts, weather labels
│       ├── prompt/                                       # Weekly-outfits builder + JSON parser
│       ├── llm/                                          # Language model provider
│       ├── weather/                                      # Weather API provider
│       ├── cache/                                        # Cache client + key helpers
│       └── week-start.ts                                 # UTC Sunday resolve + fallback

apps/worker-scheduler/
└── src/
    ├── lib/week-start.ts                                 # UTC Sunday stamped on Sunday dispatch
    └── flows/
        ├── registry.ts                                   # weekday → weeklyOutfitsFlow
        └── weekly-outfits.flow.ts                        # User query + message dispatch
```

---

## Testing

Unit and integration tests cover the workflow's critical paths:

| Test file | Coverage |
|---|---|
| `tests/unit/week-start.test.ts` | Payload `weekStart` validation and current-UTC-Sunday fallback |
| `tests/unit/generate-weekly-outfits-workflow.test.ts` | Workflow uses payload `weekStart` (or current Sunday) before steps |
| `tests/integration/workflow-steps.test.ts` | End-to-end data flow through steps 1–4 (mocked externals) |
| `tests/unit/prompt-builder.test.ts` | Prompt construction and response parsing |
| `tests/unit/board-layout.test.ts` | Flat-lay collage layout by piece type + export bounds |
| `tests/unit/weekly-outfits-repository.test.ts` | Idempotent save, layout columns, image_url update |
| `tests/unit/generate-images-step.test.ts` | Board-position CF Images composite + R2 upload |
| `tests/unit/weekly-outfits-cache.test.ts` | Cache key deletion |
| `tests/unit/invalidate-weekly-outfits-cache-step.test.ts` | Step 5 behavior |
| `tests/unit/set-weekly-outfits-notification-step.test.ts` | Step 6 behavior |
| `tests/unit/workflows-registry.test.ts` | Endpoint registration |
| `apps/worker-scheduler/tests/unit/week-start.test.ts` | Scheduler UTC Sunday calculation |
| `apps/worker-scheduler/tests/unit/weekly-outfits-flow.test.ts` | Scheduler fan-out includes `weekStart` |
| `apps/worker-scheduler/tests/unit/dispatch.test.ts` | QStash batch payload includes `weekStart` |

Run from `apps/worker-ai-workflows/`:

```bash
npm test
npm run test:coverage
```

---

## Sequence Diagram (single user)

```mermaid
sequenceDiagram
    participant CRON as Scheduled job
    participant SCH as Scheduler worker
    participant DB as Database
    participant MQ as Message queue
    participant WF as Workflow worker
    participant LLM as Language model
    participant CFI as CF Images
    participant R2 as R2
    participant CACHE as Cache

    CRON->>SCH: POST /schedule/every-<day>
    SCH->>DB: SELECT eligible user_ids
    SCH->>MQ: publish [{userId, weekStart}, …]
    MQ->>WF: POST /generate-weekly-outfits {userId, weekStart}

    WF->>DB: read app_preferences + preferences + wardrobe
    WF->>WF: resolveUserLocale + fetch weather forecast
    Note over WF: Step 1 complete

    WF->>LLM: generate(prompt)
    LLM-->>WF: JSON outfit suggestions
    WF->>DB: log llm_interactions
    Note over WF: Step 2 complete

    WF->>DB: transaction: delete old + insert outfits with board layout
    Note over WF: Step 3 complete

    loop each saved outfit
        WF->>CFI: composite PNG from board positions
        WF->>R2: put outfits/{outfitId}.png
        WF->>DB: UPDATE outfits.image_url
    end
    Note over WF: Step 4 complete

    WF->>CACHE: invalidate weekly-outfits:{userId}:{week}
    Note over WF: Step 5 complete

    WF->>CACHE: set notification--new-weekly-outfits--{userId}
    Note over WF: Step 6 complete
```

---

## Related Documentation

- [`WARDROBE_PANORAMA_WORKFLOW.md`](./WARDROBE_PANORAMA_WORKFLOW.md) — sibling workflow for wardrobe panorama generation
- [`apps/worker-ai-workflows/README.md`](../README.md) — worker setup, deployment, and all workflows
- [`apps/worker-scheduler/README.md`](../../worker-scheduler/README.md) — scheduling infrastructure and adding new flows
