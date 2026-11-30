import { hasWardrobeUpdateCheck } from "../../../lib/cache/wardrobe-panorama-cache"
import { getReadDb } from "../../../lib/db/client"
import { SqlWardrobePanoramaRepository } from "../../../lib/db/wardrobe-panorama.repository"
import { createLogger } from "../../../lib/logger"

/**
 * Returns true when the workflow should generate a panorama:
 * - wardrobe-update-check marker is present (regeneration after a wardrobe change), or
 * - the user has no wardrobe_panorama yet (first generation from the web outbox).
 */
export async function checkWardrobeUpdateStep(userId: string): Promise<boolean> {
  const log = createLogger("check-wardrobe-update", userId)
  log.info("Step started")

  const hasMarker = await hasWardrobeUpdateCheck(userId)
  if (hasMarker) {
    log.info("Step completed", { shouldRun: true, reason: "wardrobe-update-check" })
    return true
  }

  const panoramaRepo = new SqlWardrobePanoramaRepository(getReadDb())
  const hasPanorama = await panoramaRepo.existsForUser(userId)
  const shouldRun = !hasPanorama
  log.info("Step completed", {
    shouldRun,
    reason: shouldRun ? "first-generation" : "no-update-marker",
  })

  return shouldRun
}
