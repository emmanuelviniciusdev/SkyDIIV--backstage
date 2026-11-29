/** UTC Sunday of the target week, matching SkyDIIV web `getWeekStartKey()`. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const WEEK_START_ERROR = "weekStart must be YYYY-MM-DD and a Sunday in UTC"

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

/**
 * Uses `weekStart` when present. It must be `YYYY-MM-DD` and a Sunday in UTC.
 * When absent, returns the current UTC Sunday.
 */
export function resolveWeekStartDate(weekStart: unknown, now: Date = new Date()): string {
  if (weekStart === undefined) {
    return getCurrentWeekStartDate(now)
  }
  if (typeof weekStart !== "string" || !ISO_DATE.test(weekStart)) {
    throw new Error(WEEK_START_ERROR)
  }

  const [year, month, day] = weekStart.split("-").map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== weekStart) {
    throw new Error(WEEK_START_ERROR)
  }
  if (date.getUTCDay() !== 0) {
    throw new Error(WEEK_START_ERROR)
  }

  return weekStart
}
