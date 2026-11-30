# Generate Wardrobe Panorama Workflow

This document describes the **generate-wardrobe-panorama** workflow end to end: how it is triggered, what each durable step does, which external services it touches, and how it integrates with the SkyDIIV web app.

---

## Overview

The **generate-wardrobe-panorama** workflow produces a personalized **markdown panorama** of a user's wardrobe — an editorial-style analysis covering balance, style, and shopping suggestions — and enqueues marketplace scrape search terms via the transactional outbox. Given a `userId`, it:

1. Verifies this is a first generation (no panorama yet) or the web app has marked the wardrobe as needing a refresh
2. Loads the user's profile, preferences, shopping-size preferences, and wardrobe from the database
3. Calls a language model to generate the panorama text (user language) plus structured shopping search suggestions (2–5)
4. Persists the markdown panorama to the database (one record per user, updated on re-run)
5. Invalidates related cache entries and sets an unread notification
6. Inserts a `scrape-shopping-suggestions` outbox event and triggers `worker-outbox-events` (which publishes to CF Queues in batch)

**Hosted in:** `worker-ai-workflows` (workflow worker)  
**Endpoint:** `POST /generate-wardrobe-panorama`  
**Payload:** `{ "userId": "<uuid>" }`

The workflow operates on **one user at a time**. A dispatched message does **not** guarantee execution: step 1 exits early unless this is a first generation (no `wardrobe_panorama` row) **or** the web app has set a cache marker indicating the wardrobe changed. In production, Thursday regenerations are published only for users who already have a panorama, the update marker, **and** at least **15** clothing items. First generation is published by the SkyDIIV web app as a `generate-wardrobe-panorama` outbox event and routed by `worker-outbox-events`.

---

## End-to-End Architecture

```mermaid
graph TD
    WEB["SkyDIIV web app\n(wardrobe changed)"]
    CACHE0["Cache\nset update marker"]
    CRON["Scheduled job\n(configured externally)"]
    SCHED["worker-scheduler"]
    DB0["Database\n(users with wardrobe)"]
    MQ["Message queue\n(one message per user)"]
    WORKER["worker-ai-workflows\n(POST /generate-wardrobe-panorama)"]
    WF["Durable workflow\nretryable steps"]

    WEB --> CACHE0
    CRON --> SCHED
    SCHED --> DB0
    SCHED --> CACHE0
    SCHED --> MQ
    MQ --> WORKER
    WORKER --> WF

    WF --> S1["Step 1: check-wardrobe-update"]
    S1 --> CACHE1["Cache\nread update marker"]
    S1 -.->|marker missing| SKIP["Exit — no-op"]

    S1 --> S2["Step 2: build-prompt"]
    S2 --> DB1["Database\n(read user, prefs, shopping prefs, wardrobe)"]

    S2 --> S3["Step 3: execute-prompt"]
    S3 --> LLM["LLM"]
    S3 --> LLMLOG["Database\nllm_interactions audit log"]

    S3 --> S4["Step 4: save-panorama"]
    S4 --> DB2["Database\n(write wardrobe_panorama markdown)"]

    S4 --> S5["Step 5: invalidate-wardrobe-panorama-cache"]
    S5 --> CACHE2["Cache\nclear marker + cached panorama"]

    S5 --> S6["Step 6: set-wardrobe-panorama-notification"]
    S6 --> CACHE3["Cache\nset unread notification"]

    S6 --> S7["Step 7: enqueue-shopping-suggestions"]
    S7 --> DB3["Database\noutbox_events PENDING"]
    S7 --> QS["QStash batchJSON"]
    QS --> OUTBOX["worker-outbox-events"]
    OUTBOX --> CF["CF Queues\nmessages/batch"]
```

### Component roles

| Component | Repository path | Role |
|---|---|---|
| SkyDIIV web app | _(separate repo)_ | Sets the wardrobe-update marker when the user changes their wardrobe; reads the panorama from the database (via cached API); consumes notification keys |
| `worker-scheduler` | `apps/worker-scheduler/` | Optional upstream dispatcher; queries users with large enough wardrobes, filters by update marker, and publishes messages to the queue |
| `worker-ai-workflows` | `apps/worker-ai-workflows/` | Hosts the durable workflow and all step implementations |
| `worker-outbox-events` | `apps/worker-outbox-events/` | Processes `scrape-shopping-suggestions` outbox rows and batch-publishes to CF Queues |
| `robot-scrape-products` | `apps/robot-scrape-products/` | Pulls CF Queues messages and scrapes marketplaces |

---

## Triggering and Scheduling

The workflow itself only requires a signed `POST /generate-wardrobe-panorama` with a `userId`. How and when those requests are produced is configured outside this worker.

### Web app marker (execution gate)

Before any generation happens, the SkyDIIV web app must set a cache marker when the user's wardrobe changes:

```
wardrobe-update-check:{userId}--wardrobe-panorama
```

Step 1 checks for this key. If it is absent **and** a `wardrobe_panorama` row already exists, the workflow **exits successfully without doing any work**. First generation (no panorama yet) still runs so the web app's outbox event can produce the first markdown without waiting for Thursday. The scheduler applies the marker filter before dispatching regenerations.

### Scheduled dispatch (via worker-scheduler)

In the current setup, `worker-scheduler` acts as the bulk entry point:

1. An external **scheduled job** calls a weekday endpoint on the scheduler worker (today: `POST /schedule/every-thursday`).
2. The scheduler verifies the request signature, resolves the flow registered for that weekday, and runs `generateWardrobePanoramaFlow`.
3. The flow queries users with at least **15 clothing items**, keeps only those who already have a `wardrobe_panorama` row and the wardrobe-update cache marker, and drops anyone with a PENDING `generate-wardrobe-panorama` outbox row. It publishes one queue message per remaining user. First generation is not dispatched here.

The weekday, schedule expression, and endpoint are configured in the external scheduler and the scheduler's flow registry — not in this workflow. Changing the schedule does not require changes to `generate-wardrobe-panorama`.

### Eligible users (scheduler)

The scheduler selects users who have at least **15** rows in `clothing_items` **and** an existing `wardrobe_panorama` row. First generation is owned by the web app's `generate-wardrobe-panorama` outbox event (`4e8b1c6a-2f47-4d9e-a3b5-7c1d0e6f8a92`, broker `QStash`), routed by `worker-outbox-events` to this endpoint.

It then keeps users whose `wardrobe-update-check:{userId}--wardrobe-panorama` cache marker is present and who do not already have a PENDING `generate-wardrobe-panorama` outbox row. That last filter prevents a double publish when first generation is still in flight. Users under 15 pieces are never dispatched; the update marker stays until a later Thursday when the wardrobe is large enough.

The workflow still re-checks the marker (or first-generation absence of a panorama) at step 1 as a safety gate. It does not re-count clothing items.

### Message dispatch

```29:50:apps/worker-scheduler/src/flows/generate-wardrobe-panorama.flow.ts
export async function dispatchUsersToPanoramaWorkflow(users: { userId: string }[]): Promise<number> {
  // ...
  const messages = batch.map((user) => ({
    url: workerUrl,
    body: { userId: user.userId } satisfies GenerateWardrobePanoramaPayload,
    headers: { "Content-Type": "application/json" },
  }))
  await client.batchJSON(messages)
  // ...
}
```

- Messages are batched in groups of **100** (queue provider limit)
- `WORKER_AI_WORKFLOWS_URL` on `worker-scheduler` must be this worker's origin (no path); the scheduler appends `/generate-wardrobe-panorama`

### Manual / ad-hoc trigger

For local development or debugging, POST directly to the workflow endpoint (requires signed requests in production; expose the local worker via a tunnel and set `WORKER_AI_WORKFLOWS_URL` for callback routing):

```bash
curl -X POST https://<worker-origin>/generate-wardrobe-panorama \
  -H "Content-Type: application/json" \
  -d '{"userId": "<USER_ID>"}'
```

Ensure the wardrobe-update cache marker exists for the user, or step 1 will exit immediately. Production dispatch already requires at least 15 clothing items; an ad-hoc POST is not size-gated.

---

## Workflow Definition

**Source:** `src/workflows/generate-wardrobe-panorama/workflow.ts`  
**Registration:** `src/workflows/index.ts` under key `"generate-wardrobe-panorama"`

Each step is wrapped in `context.run("<step-name>", …)`, making it a **durable workflow step**. If a step fails, only that step is retried on the next invocation — completed steps are not re-executed.

At the start of every run, `resetDbClients()` clears the database connection singletons so they pick up environment bindings injected in `src/index.ts`.

### Early exit

If step 1 returns `false`, the workflow logs a skip message and returns without running steps 2–7. This is intentional — not an error.

---

## Step-by-Step Reference

### Step 1 — `check-wardrobe-update`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/check-wardrobe-update.ts`  
**Cache module:** `src/lib/cache/wardrobe-panorama-cache.ts`

Checks whether the cache marker exists:

```
wardrobe-update-check:{userId}--wardrobe-panorama
```

| Result | Behavior |
|---|---|
| Marker present | Returns `true`; workflow continues (regeneration) |
| Marker absent, no `wardrobe_panorama` row | Returns `true`; workflow continues (first generation) |
| Marker absent, panorama already exists | Returns `false`; workflow exits (no-op) |
| Cache unavailable | Treated as marker absent; first generation still runs when no panorama exists |

This step is the **execution gate** between "message received" and "work performed".

---

### Step 2 — `build-prompt`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/build-prompt.ts`

Loads data and assembles the language model prompt via `buildWardrobePanoramaPrompt()` (see [I18N.md](./I18N.md)).

| Input | Source | Notes |
|---|---|---|
| User locale | `app_preferences` + `domains` | Resolved via `resolveUserLocale()`; used for output-language directive and pt-BR fallback strings |
| User name | `users` | `preferred_name`, falling back to `first_name` + `last_name`; pt-BR fallback when missing |
| Preferences | `weekly_outfit_preferences` | Optional — location and routine description |
| Shopping preferences | `shopping_suggestions_preferences` | Optional — gender / top / bottom / foot sizes for scrape enrichment |
| Wardrobe items | `clothing_items` + `clothing_item_colors` + `domains` | ID, title, catalog colors, catalog size (`id_size`), piece type and subtype per item (type/subtype/colors/size always in en-US; title in user's language) |

**Parallel fetches:** locale, user profile, preferences, shopping preferences, and wardrobe are loaded concurrently.

**Soft handling:** Missing preferences use locale-specific fallback text in the prompt. An empty wardrobe is represented with a localized "no items" string — the step does not throw. (In practice, the scheduler only dispatches users with ≥15 pieces.) Missing shopping preferences still allow enqueue (sizes/gender published as `null`).

**Outputs passed to later steps:**

| Field | Purpose |
|---|---|
| `locale` | Resolved user locale (`pt-BR`, `es-PE`, `en-US`) |
| `prompt` | Full localized prompt string for the language model |
| `wardrobeItems` | Summary list for logging |
| `validClothingItemIds` | All wardrobe IDs (reserved for future validation) |
| `shoppingPreferences` | Size/gender prefs for step 7 (or `null`) |

---

### Step 3 — `execute-prompt`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/execute-prompt.ts`  
**Parser:** `src/lib/prompt/panorama-response.ts`

1. Calls the configured language model (temperature `0.2`)
2. Parses the response into markdown content + shopping suggestions JSON (2–5 items)
3. Logs the interaction to `llm_interactions` on success (or ERROR on LLM/parse failure)
4. Returns `{ content, suggestions, llmInteractionId }` for steps 4 and 7

**Expected model output:** Markdown prose with exactly three sections (see [Prompt Design](#prompt-design)), **in the user's language**, followed by a trailing ` ```json ` fence:

```markdown
## equilíbrio do guarda-roupa
...

## seu estilo
...

## o que vale buscar
...

\`\`\`json
[
  { "searchTerm": "blazer casual bege", "brand": null, "sizeCategory": "top" },
  { "searchTerm": "tênis branco minimalista", "brand": "Nike", "sizeCategory": "foot" }
]
\`\`\`
```

Only the markdown (without the JSON fence) is stored in `wardrobe_panorama.content`.

**Hard failures:**
- Language model API error (logged to `llm_interactions` with `status = 'ERROR'`, then re-thrown)
- Missing/invalid trailing JSON shopping-suggestions block (same ERROR log + re-throw)

---

### Step 4 — `save-panorama`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/save-panorama.ts`  
**Repository:** `src/lib/db/wardrobe-panorama.repository.ts`

Persists the **markdown-only** panorama to the database.

**Idempotency:** One row per user in `wardrobe_panorama`:
- **Insert** if no existing row for the user
- **Update** if a row already exists (content, `llm_interaction_id`, `generated_at`, audit fields)

**Hard failures:**
- Database write error

---

### Step 5 — `invalidate-wardrobe-panorama-cache`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/invalidate-wardrobe-panorama-cache.ts`  
**Cache module:** `src/lib/cache/wardrobe-panorama-cache.ts`

Deletes **both** wardrobe-panorama-related cache keys for the user:

| Key | Purpose |
|---|---|
| `wardrobe-update-check:{userId}--wardrobe-panorama` | Clears the update marker (prevents re-generation on next dispatch unless the web app sets it again) |
| `wardrobe-panorama:{userId}` | Busts the cached panorama API response |

**Non-fatal:** If the cache is unavailable, a warning is logged and the workflow continues.

---

### Step 6 — `set-wardrobe-panorama-notification`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/set-wardrobe-panorama-notification.ts`  
**Cache module:** `src/lib/cache/notification-cache.ts`

Sets an unread notification flag in the cache:

```
Key:   notification--new-wardrobe-panorama--{userId}
Value: {"updatedAt":"<ISO timestamp>"}
```

**Non-fatal:** Same graceful-degradation behavior as cache invalidation.

---

### Step 7 — `enqueue-shopping-suggestions`

**Source:** `src/workflows/generate-wardrobe-panorama/steps/enqueue-shopping-suggestions.ts`

Composes scrape `searchParams` from LLM suggestions + `shopping_suggestions_preferences`, inserts a `PENDING` `outbox_events` row for catalog event `scrape-shopping-suggestions` (`22526aec-…`), and triggers `worker-outbox-events` via QStash `batchJSON`.

| Field | Source |
|---|---|
| `marketplace` | Fixed `"enjoei"` |
| `userId` | Workflow payload |
| `searchParams[].searchTerm` / `brand` | LLM JSON |
| `searchParams[].gender` | Preferences (or `null`) |
| `searchParams[].topSize` / `bottomSize` / `footSize` | Preferences for the LLM `sizeCategory` only; others `null` |

**Behavior:**
- Empty suggestions → no-op (logged)
- Outbox insert failure → fatal
- QStash publish failure after insert → warning only (catch-up reprocesses `PENDING`)

Downstream: `worker-outbox-events` batch-publishes `{ event, payload }` to `CF_SCRAPE_SHOPP_SUGG_QUEUE_ID` via `POST .../messages/batch`.

---

## Prompt Design

**Source:** `src/lib/i18n/prompts/wardrobe-panorama.ts`

The prompt is **always written in Brazilian Portuguese (pt-BR)**, regardless of the user's locale. The model is instructed to respond in the user's language via an explicit output-language directive in the prompt intro. Item titles may be in the user's language — the model is told not to translate them. Catalog colors and sizes are always English (en-US) domain names.

### Output language directive

The prompt intro includes: `"Responda sempre em {languageName}."`, where `languageName` is resolved from the user's locale:

| Locale | Language name used in prompt |
|---|---|
| `pt-BR` | português brasileiro |
| `es-PE` | espanhol peruano |
| `en-US` | inglês americano |

### Required sections (in order)

| Section | Content |
|---|---|
| `## equilíbrio do guarda-roupa` | Patterns, concentrations, and gaps based on pieces, types, subtypes, catalog colors, sizes, and the summary |
| `## seu estilo` | Predominant style in 2–3 sentences; compare with user-stated preferences when available |
| `## o que vale buscar` | 2–4 specific piece types that would complement the wardrobe, with justification |
| Trailing ` ```json ` block | 2–5 objects: `{ searchTerm, brand, sizeCategory }` where `sizeCategory` is `top` \| `bottom` \| `foot` \| `none` |

### Input sections in the prompt

1. **DADOS DO USUÁRIO** — preferred name (falls back to first + last name)
2. **PREFERÊNCIAS DO USUÁRIO** — location and routine description (or `"não definidas"`)
3. **DADOS DO GUARDA-ROUPA**:
   - **Format note** — explains type/subtype/colors/size are always in English (en-US); titles may be in the user's language
   - **RESUMO POR TIPO** — piece count grouped by type and subtype, sorted by frequency, e.g.:
     ```
     - Top: 8 peças → T-Shirt (5), Shirt (3)
     - Bottom: 5 peças → Jeans (3), Shorts (2)
     Total: 13 peças
     ```
   - **PEÇAS** — one line per item:
     ```
     ID: {id} Título: {title}; Tipo: {pieceType}; Subtipo: {pieceSubtype}; Cores: {colors}; Tamanho: {size}
     ```
     `Tipo`, `Subtipo`, `Cores`, and `Tamanho` are catalog domain names in English (en-US). `Título` reflects the user's language.

### Constraints

- Use only the data provided
- Use **Type / Subtype** fields (English en-US values) to categorize items
- Use the type summary to identify wardrobe proportions and imbalances
- Do not translate item titles
- If preferences are undefined, analyze wardrobe data only
- Address the user by name when appropriate
- Respond in the user's language (as instructed in the prompt intro)

---

## Database Schema (tables touched)

| Table | Operation | Purpose |
|---|---|---|
| `users` | Read | User's preferred name (fallback: first + last) for personalized prompt |
| `weekly_outfit_preferences` | Read | Optional location and routine description |
| `shopping_suggestions_preferences` | Read | Optional gender / size filters for scrape payload |
| `clothing_items` | Read | Wardrobe items with titles, image URLs, `id_size`, and piece type/subtype FKs |
| `clothing_item_colors` | Read (join) | Catalog colors attached to each piece (`color_id` → `piece_color` domain) |
| `domains` | Read (join) | Piece type, subtype, color, and size names (`piece_type` / `piece_subtype` / `piece_color` / `piece_size`) |
| `wardrobe_panorama` | Write | One markdown panorama per user (insert or update) |
| `llm_interactions` | Write | Audit log of the language model call |
| `outbox_events` | Write | PENDING `scrape-shopping-suggestions` for worker-outbox-events |

`wardrobe_panorama.content` and `llm_interactions.prompt` / `response` are ciphertext at rest. Prompt inputs (`users` names, `weekly_outfit_preferences.location` / `routine_description`, `shopping_suggestions_preferences` sizes and gender, `clothing_items.image_url`) are decrypted before the LLM call. `clothing_items.title`, catalog color/size domain names, and `outbox_events.payload` stay plaintext. See [FIELD_ENCRYPTION.md](./FIELD_ENCRYPTION.md).

### Key conventions

| Field | Value |
|---|---|
| `wardrobe_panorama.user_id` | One row per user |
| `wardrobe_panorama.content` | Markdown from the language model, stored as envelope ciphertext |
| `wardrobe_panorama.llm_interaction_id` | FK to the audit log entry from step 3 |
| `wardrobe_panorama.generated_at` | Timestamp of the latest generation |
| `created_by` / `updated_by` | `'worker-ai-workflows'` |

### Entity relationship (simplified)

```mermaid
erDiagram
    users ||--o| wardrobe_panorama : ""
    users ||--o| weekly_outfit_preferences : "read-only input"
    users ||--o{ clothing_items : "read-only input"
    wardrobe_panorama }o--o| llm_interactions : ""

    wardrobe_panorama {
        text content "localized markdown"
        uuid llm_interaction_id FK
        timestamp generated_at
    }

    clothing_items {
        string title
        string colors "via clothing_item_colors"
        string size "id_size domain name"
    }
```

---

## Web App Integration (cache)

These cache key formats **must stay in sync** with the SkyDIIV web app.

| Key pattern | Operation | When | Purpose |
|---|---|---|---|
| `wardrobe-update-check:{userId}--wardrobe-panorama` | Set | Web app (wardrobe changed) | Gate — workflow runs only when this exists |
| `wardrobe-update-check:{userId}--wardrobe-panorama` | Delete | Step 5 | Clear gate after successful generation |
| `wardrobe-panorama:{userId}` | Delete | Step 5 | Bust cached panorama API response |
| `notification--new-wardrobe-panorama--{userId}` | Set | Step 6 | Signal unread panorama to the user |

### Dispatch vs. execution

```mermaid
flowchart LR
    subgraph run["Panorama generated"]
        A1["Web app sets marker"] --> A2["Scheduler dispatches message"] --> A3["Step 1 finds marker"] --> A4["Panorama generated"]
    end

    subgraph wait["Marker waits"]
        B1["Web app sets marker"] --> B2["No dispatch yet"] --> B3["Marker waits until next scheduled run"]
    end

    subgraph noop["No-op exit"]
        C1["No marker"] --> C2["Scheduler dispatches message"] --> C3["Step 1 exits (no-op)"]
    end

    subgraph unpublished["Not published"]
        D1["Fewer than 15 pieces"] --> D2["Scheduler skips user"] --> D3["No queue message; marker stays"]
    end
```

---

## Configuration

Environment variable names required to run this workflow:

### Workflow worker secrets

Set via `wrangler secret put <KEY>` (production) or `.dev.vars` (local):

| Variable | Required | Used by |
|---|---|---|
| `DATABASE_URL` | ✅ | Read pool (SELECT queries) |
| `DATABASE_URL_UNPOOLED` | ✅ | Write pool (INSERT/UPDATE) |
| `QSTASH_URL` | ✅ | Workflow callback routing |
| `QSTASH_TOKEN` | ✅ | Workflow orchestration |
| `QSTASH_CURRENT_SIGNING_KEY` | ✅ | Request verification |
| `QSTASH_NEXT_SIGNING_KEY` | ✅ | Key rotation |
| `WORKER_AI_WORKFLOWS_URL` | ✅ | Public worker origin (no path) |
| `GEMINI_API_KEY` | ✅ | Language model calls |
| `GEMINI_MODEL` | — | Model name override |
| `UPSTASH_REDIS_REST_URL` | ✅* | Cache gate, invalidation, notifications |
| `UPSTASH_REDIS_REST_TOKEN` | ✅* | Cache gate, invalidation, notifications |
| `WORKER_OUTBOX_EVENTS_URL` | ✅ | Origin of worker-outbox-events (step 7 QStash trigger) |

\*Steps 1, 5, and 6 degrade gracefully when the cache is not configured (step 1 treats missing cache as "marker absent").

This workflow does **not** use object storage, the image service binding, or Cloudflare Queues credentials directly (CF publish is owned by `worker-outbox-events`).

### Scheduler worker secrets (separate deployable)

| Variable | Purpose |
|---|---|
| `WORKER_AI_WORKFLOWS_URL` | worker-scheduler origin → `{origin}/generate-wardrobe-panorama` |
| `QSTASH_TOKEN` | Publishing batch messages |
| `DATABASE_URL` | Query users with sufficient wardrobe size |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (or `REDIS_URL`) | Filter users by wardrobe-update cache marker |

---

## Error Handling and Operational Behavior

### Failure modes by step

| Step | Fatal? | Notes |
|---|---|---|
| Missing `userId` in payload | ✅ Fatal | Throws before any step runs |
| Update marker absent | ❌ No-op | Step 1 returns `false`; workflow exits cleanly |
| Language model / parse failure | ✅ Fatal | Step 3 throws; prior steps not re-run on retry |
| Database save failure | ✅ Fatal | Step 4 throws |
| Cache invalidation failure | ❌ Non-fatal | Warning logged |
| Notification set failure | ❌ Non-fatal | Warning logged |
| Outbox insert failure | ✅ Fatal | Step 7 throws |
| QStash publish after outbox insert | ❌ Non-fatal | Warning logged; catch-up reprocesses `PENDING` |

### Idempotency

Safe to re-run for the same `userId` when the update marker is present. The save step updates the existing `wardrobe_panorama` row rather than creating duplicates.

After a successful run, step 5 deletes the update marker. The panorama will not regenerate on the next scheduled dispatch unless the web app sets the marker again (i.e., the user changes their wardrobe).

The scheduler does not publish a message for users with fewer than 15 clothing items. Their update marker is left in place, so a later Thursday can dispatch once the wardrobe is large enough.

### Logging

All steps emit structured JSON logs via `createLogger("<component>", userId)`. Log fields include step name, counts, latencies, and error messages.

---

## Security

- **No end-user authentication** on the workflow endpoint — it is an internal automation surface
- All workflow requests are **cryptographically signed** by the message queue and verified before any step executes
- `GET /` is the only unsigned endpoint (health check)
- `userId` comes from the verified request payload; the workflow never trusts client-supplied identity outside that envelope
- Database credentials are worker secrets, never in source control

---

## Source File Map

```
apps/worker-ai-workflows/
├── src/
│   ├── index.ts                                              # Worker entry; env injection + routing
│   ├── workflows/
│   │   ├── index.ts                                          # Workflow registry
│   │   └── generate-wardrobe-panorama/
│   │       ├── workflow.ts                                   # Workflow orchestration
│   │       └── steps/
│   │           ├── check-wardrobe-update.ts                  # Step 1
│   │           ├── build-prompt.ts                           # Step 2
│   │           ├── execute-prompt.ts                         # Step 3
│   │           ├── save-panorama.ts                          # Step 4
│   │           ├── invalidate-wardrobe-panorama-cache.ts     # Step 5
│   │           └── set-wardrobe-panorama-notification.ts     # Step 6
│   └── lib/
│       ├── db/
│       │   ├── users.repository.ts                           # User profile (preferred / first+last name)
│       │   ├── preferences.repository.ts
│       │   ├── wardrobe.repository.ts
│       │   ├── wardrobe-panorama.repository.ts
│       │   └── llm-interactions.repository.ts
│       ├── llm/                                              # Language model provider
│       └── cache/
│           ├── wardrobe-panorama-cache.ts                    # Marker check + invalidation
│           └── notification-cache.ts

apps/worker-scheduler/
└── src/
    ├── flows/
    │   ├── registry.ts                                           # weekday → generateWardrobePanoramaFlow
    │   └── generate-wardrobe-panorama.flow.ts                    # User query + cache filter + dispatch
    └── lib/cache/
        └── wardrobe-panorama-cache.ts                              # Update-marker filter
```

---

## Testing

Unit and integration tests cover the workflow's critical paths:

| Test file | Coverage |
|---|---|
| `tests/integration/generate-wardrobe-panorama.test.ts` | Prompt build, LLM parse (markdown + suggestions), DB save |
| `tests/unit/panorama-response.test.ts` | Markdown/JSON split, schema, max 5 suggestions |
| `tests/unit/compose-search-params.test.ts` | Size category enrichment from shopping prefs |
| `tests/unit/enqueue-shopping-suggestions-step.test.ts` | Outbox insert + QStash batch trigger |
| `tests/unit/outbox-publish.test.ts` | WORKER_OUTBOX_EVENTS_URL + batchJSON |
| `tests/unit/check-wardrobe-update-step.test.ts` | Step 1 marker gate and first-generation fallback |
| `tests/unit/wardrobe-panorama-cache.test.ts` | Cache key helpers |
| `tests/unit/invalidate-wardrobe-panorama-cache-step.test.ts` | Step 5 behavior |
| `tests/unit/set-wardrobe-panorama-notification-step.test.ts` | Step 6 behavior |
| `apps/worker-scheduler/tests/unit/generate-wardrobe-panorama-flow.test.ts` | Scheduler fan-out, existing-panorama filter, pending-outbox exclusion |
| `apps/worker-scheduler/tests/unit/wardrobe-panorama-cache.test.ts` | Scheduler update-marker filter |

Run from `apps/worker-ai-workflows/`:

```bash
npm test
npm run test:coverage
```

---

## Sequence Diagram (single user, marker present)

```mermaid
sequenceDiagram
    participant WEB as Web app
    participant CACHE as Cache
    participant CRON as Scheduled job
    participant SCH as Scheduler worker
    participant DB as Database
    participant MQ as Message queue
    participant WF as Workflow worker
    participant LLM as Language model

    WEB->>CACHE: SET wardrobe-update-check:{userId}--wardrobe-panorama

    CRON->>SCH: POST /schedule/every-<day>
    SCH->>DB: SELECT users with >= 15 pieces
    SCH->>CACHE: EXISTS wardrobe-update-check:… (filter)
    SCH->>MQ: publish [{userId}, …] (>= 15 pieces and marker present)
    MQ->>WF: POST /generate-wardrobe-panorama {userId}

    WF->>CACHE: EXISTS wardrobe-update-check:…
    Note over WF: Step 1 — marker found

    WF->>DB: read app_preferences + user + preferences + wardrobe
    WF->>WF: resolveUserLocale
    Note over WF: Step 2 complete

    WF->>LLM: generate(prompt)
    LLM-->>WF: markdown panorama
    WF->>DB: log llm_interactions
    Note over WF: Step 3 complete

    WF->>DB: INSERT or UPDATE wardrobe_panorama
    Note over WF: Step 4 complete

    WF->>CACHE: DEL wardrobe-update-check:… + wardrobe-panorama:…
    Note over WF: Step 5 complete

    WF->>CACHE: SET notification--new-wardrobe-panorama--{userId}
    Note over WF: Step 6 complete
```

---
