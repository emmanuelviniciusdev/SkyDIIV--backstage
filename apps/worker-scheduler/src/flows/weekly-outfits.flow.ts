import { getDb } from "../lib/db/client"
import { SqlUsersRepository } from "../lib/db/users.repository"
import type { EligibleUser } from "../lib/db/users.repository"
import { getQStashClient } from "../lib/qstash"
import { createLogger } from "../lib/logger"
import { getCurrentWeekStartDate } from "../lib/week-start"
import { resolveGenerateWeeklyOutfitsUrl } from "../lib/worker-ai-workflows-url"
import type { FlowResult, ScheduleFlow } from "./types"

/** Maximum number of messages in a single QStash batch call. */
const BATCH_SIZE = 100

export interface GenerateWeeklyOutfitsPayload {
  userId: string
  /** UTC Sunday of the target week (`YYYY-MM-DD`). */
  weekStart: string
}

/**
 * Publishes one QStash message per eligible user to the worker-ai-workflows
 * generate-weekly-outfits endpoint ({WORKER_AI_WORKFLOWS_URL}/generate-weekly-outfits),
 * batching requests in groups of BATCH_SIZE (QStash limit: 100/call).
 *
 * Returns the total number of messages dispatched.
 */
export async function dispatchUsersToWorkflow(
  users: EligibleUser[],
  weekStart: string = getCurrentWeekStartDate(),
): Promise<number> {
  if (users.length === 0) return 0

  const workerUrl = resolveGenerateWeeklyOutfitsUrl()

  const client = getQStashClient()
  let dispatched = 0

  for (let i = 0; i < users.length; i += BATCH_SIZE) {
    const batch = users.slice(i, i + BATCH_SIZE)
    const messages = batch.map((user) => ({
      url: workerUrl,
      body: { userId: user.userId, weekStart } satisfies GenerateWeeklyOutfitsPayload,
      headers: { "Content-Type": "application/json" },
    }))

    await client.batchJSON(messages)
    dispatched += batch.length
  }

  return dispatched
}

/**
 * Weekly outfits flow.
 *
 * 1. Query weekly_outfit_preferences for users with location and
 *    routine_description present (legacy plaintext or sealed columns).
 * 2. Keep only users whose wardrobe meets the SkyDIIV web 2.3.0 minimum
 *    (4 tops, 2 bottoms, 1 footwear by domains.source).
 * 3. Batch-publish { userId, weekStart } to the worker-ai-workflows
 *    generate-weekly-outfits endpoint via QStash. weekStart is the UTC Sunday
 *    of the week this dispatch ran, so a delayed QStash delivery stays on that week.
 * 4. Report how many messages were dispatched.
 */
export const weeklyOutfitsFlow: ScheduleFlow = {
  name: "weekly-outfits",

  async run(): Promise<FlowResult> {
    const log = createLogger("weekly-outfits-flow")

    const db = getDb()
    const repo = new SqlUsersRepository(db)
    const users = await repo.findUsersWithOutfitPreferences()
    log.info("Users with outfit preferences fetched", { count: users.length })

    if (users.length === 0) {
      log.warn("No users with outfit preferences found — nothing to dispatch")
      return { flow: this.name, dispatched: 0 }
    }

    const eligible = await repo.filterUsersMeetingWeeklyOutfitWardrobeMinimum(users)
    log.info("Users meeting wardrobe minimum", {
      count: eligible.length,
      skipped: users.length - eligible.length,
    })

    if (eligible.length === 0) {
      log.warn("No users meeting wardrobe minimum — nothing to dispatch")
      return { flow: this.name, dispatched: 0 }
    }

    const weekStart = getCurrentWeekStartDate()
    const dispatched = await dispatchUsersToWorkflow(eligible, weekStart)
    log.info("Workflow dispatch complete", { dispatched, weekStart })

    return { flow: this.name, dispatched }
  },
}
