# Field encryption

Listed database columns this worker reads or writes use the same envelope as SkyDIIV web app. Workflow steps, prompts, geocoding, object storage, and signed workflow payloads stay plaintext. Repositories encrypt on write and decrypt on read.

## Byte layout

- AES-256-GCM.
- Per-row data key (DEK), wrapped by the key-encryption key (KEK).
- Standard base64 of `12-byte nonce || ciphertext || 16-byte tag`.
- Field additional authenticated data is UTF-8 `table + NUL + column + NUL + row id`.
- The wrapped DEK has no additional authenticated data.
- The row id is chosen before encrypting.

Each sealed row stores `dek`, `kek_version`, and `encrypted_columns`. `encrypted_columns` names the columns that currently hold ciphertext. Null listed values stay null and are omitted from that array.

The shared sealer records hash column names in `lookup_columns` (`email_lookup`), matching SkyDIIV web 2.3.2. `encrypted_columns` still lists ciphertext columns (`email`). The HMAC input is unchanged: `users` + NUL + `email` + NUL + normalized email. This worker does not insert user rows today.

A row with `dek` null is legacy plaintext. The next successful write of a listed column seals every non-null listed column on that row.

If the key store cannot supply the KEK version a write needs, the worker does not persist plaintext for that listed column and the operation fails. If a row's `kek_version` is missing from the key store, the read fails.

## Columns this worker touches

| Table | Columns | This worker |
|---|---|---|
| `users` | `first_name`, `last_name`, `preferred_name` | Read |
| `weekly_outfit_preferences` | `location`, `routine_description` | Read |
| `shopping_suggestions_preferences` | `top_size`, `bottom_size`, `foot_size`, `gender` | Read |
| `clothing_items` | `image_url` | Read |
| `feedbacks_automatic_thrifting` | `reason` | Read |
| `summaries_feedbacks_automatic_thrifting` | `summary` (including empty string) | Read and write |
| `llm_interactions` | `prompt`, `client_prompt`, `response` | Write |
| `outfits` | `image_url` | Write |
| `weekly_outfits` | `location` | Write |
| `wardrobe_panorama` | `content` | Read and write |

`clothing_items.title`, `outfits.title`, `tags.name`, `outbox_events.payload`, `json_search`, `json_result`, `json_listed_product`, `weekly_outfits.weather_summary`, and `weekly_outfits.description_temperature` stay plaintext. `created_by` / `updated_by` stay plaintext on every table this worker writes; the value is the service name `worker-ai-workflows`. `created_by` / `updated_by` on `access_keys`, `domains`, `events`, and `outbox_events` also stay plaintext. `llm_interactions.client_prompt` is stored null here and is omitted from `encrypted_columns`. Historical emails in actor columns are rewritten to that email’s `email_lookup` HMAC by the provision/backfill script, not by this worker.

Summary writes load the current row, seal the new text (a new DEK for the listed set), then `UPDATE`. The `outdated` / `updated_at` compare-and-swap stays in that `UPDATE`. Outfit inserts set `dek` while `image_url` is null and store the service name in actor columns; `updateOutfitImageUrl` seals `image_url` and leaves `title` and actor columns plaintext. Weekly-outfit inserts snapshot the current `weekly_outfit_preferences.location` onto every day row and seal it with that `weekly_outfits` row’s own DEK — not the preferences DEK. Empty preference location is stored as SQL `NULL` and omitted from `encrypted_columns`.

## Keys

KEK and lookup material live in a Clouflare D1 database. They are not stored in the application database (~durrrr).

Operators create that D1 database and table `encryption_keys` with `scripts/202610_provision_encryption_keys_and_backfill/` (`provision`, then set `CLOUDFLARE_D1_ENCRYPTION_DATABASE_ID`, then `backfill`). This worker only reads the table.

| `DEPLOYMENT_ENVIRONMENT` | Key source                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `production`             | Clouflare D1 HTTP API                                                                                      |
| `staging`                | Clouflare D1 HTTP API (same table, so staging can open rows web staging sealed)                            |
| `local` or unset         | Fixed local test vectors (KEK `32×0x11`, lookup `32×0x22`, version `1`). Not secret. No key-database call. |

There is no `ENCRYPTION_KEY_SOURCE` switch.

Key-database query: `SELECT kek, kek_version, lookup_key, lookup_key_version FROM encryption_keys`. Current keys are the highest `kek_version`, then the highest `lookup_key_version`. Reads use `kek_version` on the row.

The worker does not cache those keys in Redis. Each load queries D1.

Worker secrets (GitHub Environments `staging` and `production`, `wrangler secret bulk`, never `[vars]`):

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_D1_ENCRYPTION_DATABASE_ID`
- `CLOUDFLARE_D1_API_TOKEN`
