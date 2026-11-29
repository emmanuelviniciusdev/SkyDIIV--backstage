/**
 * Midnight UTC on the Sunday that starts the current week (`YYYY-MM-DD`).
 * Must stay in sync with SkyDIIV web `getWeekStartKey()`.
 */
export function getCurrentWeekStartDate(now: Date = new Date()): string {
  const weekStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - now.getUTCDay()),
  )
  return weekStart.toISOString().slice(0, 10)
}
