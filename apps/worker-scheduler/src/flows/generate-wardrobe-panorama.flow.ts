import { filterUsersWithWardrobeUpdateCheck } from "../lib/cache/wardrobe-panorama-cache"
import { getDb } from "../lib/db/client"
import { SqlUsersRepository } from "../lib/db/users.repository"
import { SqlOutboxEventsRepository } from "../lib/db/outbox-events.repository"
import { getQStashClient } from "../lib/qstash"
import { createLogger } from "../lib/logger"
import { resolveGenerateWardrobePanoramaUrl } from "../lib/worker-ai-workflows-url"
import type { FlowResult, ScheduleFlow } from "./types"

/** Maximum number of messages in a single QStash batch call. */
const BATCH_SIZE = 100

/**
 * Minimum `clothing_items` rows before a user is dispatched.
 * Users below this threshold never receive a generate-wardrobe-panorama queue message.
 * First generation (no panorama yet) is published by the web app via outbox.
 */
export const MIN_WARDROBE_PANORAMA_PIECES = 15

export interface GenerateWardrobePanoramaPayload {
  userId: string
}

/**
 * Publishes one QStash message per eligible user to the worker-ai-workflows
 * generate-wardrobe-panorama endpoint ({WORKER_AI_WORKFLOWS_URL}/generate-wardrobe-panorama),
 * batching requests in groups of BATCH_SIZE (QStash limit: 100/call).
 *
 * Returns the total number of messages dispatched.
 */
export async function dispatchUsersToPanoramaWorkflow(users: { userId: string }[]): Promise<number> {
  if (users.length === 0) return 0

  const workerUrl = resolveGenerateWardrobePanoramaUrl()

  const client = getQStashClient()
  let dispatched = 0

  for (let i = 0; i < users.length; i += BATCH_SIZE) {
    const batch = users.slice(i, i + BATCH_SIZE)
    const messages = batch.map((user) => ({
      url: workerUrl,
      body: { userId: user.userId } satisfies GenerateWardrobePanoramaPayload,
      headers: { "Content-Type": "application/json" },
    }))

    await client.batchJSON(messages)
    dispatched += batch.length
  }

  return dispatched
}

/**
 * Wardrobe panorama flow (regenerations only).
 *
 * 1. Query clothing_items to find users with >= 15 pieces.
 * 2. Keep only users who already have a wardrobe_panorama row. First
 *    generation is the web app's generate-wardrobe-panorama outbox event.
 * 3. Keep only users whose wardrobe-update-check cache marker is present.
 * 4. Drop users who already have a PENDING generate-wardrobe-panorama
 *    outbox row so worker-outbox-events and this flow cannot both publish.
 * 5. Batch-publish { userId } only for those users.
 * 6. Report how many messages were dispatched.
 */
export const generateWardrobePanoramaFlow: ScheduleFlow = {
  name: "generate-wardrobe-panorama",

  async run(): Promise<FlowResult> {
    const log = createLogger("generate-wardrobe-panorama-flow")

    const db = getDb()
    const repo = new SqlUsersRepository(db)
    const outboxRepo = new SqlOutboxEventsRepository(db)
    const users = await repo.findUsersWithWardrobeSizeAtLeast(MIN_WARDROBE_PANORAMA_PIECES)
    log.info("Eligible users fetched", { count: users.length })

    if (users.length === 0) {
      log.warn("No users with >=15 wardrobe pieces found — nothing to dispatch")
      return { flow: this.name, dispatched: 0 }
    }

    const usersWithPanorama = await repo.filterUsersWithExistingWardrobePanorama(users)
    log.info("Users with existing wardrobe panorama", {
      count: usersWithPanorama.length,
      skipped: users.length - usersWithPanorama.length,
    })

    if (usersWithPanorama.length === 0) {
      log.warn("No users with an existing wardrobe panorama — nothing to dispatch")
      return { flow: this.name, dispatched: 0 }
    }

    const usersWithUpdateMarker = await filterUsersWithWardrobeUpdateCheck(usersWithPanorama)
    log.info("Users with wardrobe update marker", {
      count: usersWithUpdateMarker.length,
      skipped: usersWithPanorama.length - usersWithUpdateMarker.length,
    })

    if (usersWithUpdateMarker.length === 0) {
      log.warn("No users with pending wardrobe update — nothing to dispatch")
      return { flow: this.name, dispatched: 0 }
    }

    const pendingOutboxUserIds = new Set(await outboxRepo.findPendingGenerateWardrobePanoramaUserIds())
    const usersToDispatch = usersWithUpdateMarker.filter(
      (user) => !pendingOutboxUserIds.has(user.userId),
    )
    log.info("Users after pending-outbox exclusion", {
      count: usersToDispatch.length,
      skipped: usersWithUpdateMarker.length - usersToDispatch.length,
    })

    if (usersToDispatch.length === 0) {
      log.warn("All remaining users already have a PENDING generate-wardrobe-panorama outbox event")
      return { flow: this.name, dispatched: 0 }
    }

    const dispatched = await dispatchUsersToPanoramaWorkflow(usersToDispatch)
    log.info("Workflow dispatch complete", { dispatched })

    return { flow: this.name, dispatched }
  },
}
