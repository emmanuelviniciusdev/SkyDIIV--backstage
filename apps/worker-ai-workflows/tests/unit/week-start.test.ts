import { describe, it, expect, vi, afterEach } from "vitest"
import {
  WEEK_START_ERROR,
  getCurrentWeekStartDate,
  resolveWeekStartDate,
} from "../../src/lib/week-start"

describe("getCurrentWeekStartDate", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("returns the Sunday UTC date for a mid-week instant", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-11T15:00:00.000Z"))

    expect(getCurrentWeekStartDate()).toBe("2026-06-07")
  })

  it("returns the same date when already on Sunday UTC", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-07T00:00:00.000Z"))

    expect(getCurrentWeekStartDate()).toBe("2026-06-07")
  })

  it("returns that week's Sunday on Saturday UTC", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-13T23:59:59.999Z"))

    expect(getCurrentWeekStartDate()).toBe("2026-06-07")
  })
})

describe("resolveWeekStartDate", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("uses the current UTC Sunday when weekStart is absent", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-10T12:00:00.000Z"))

    expect(resolveWeekStartDate(undefined)).toBe("2026-06-07")
  })

  it("returns a valid UTC Sunday YYYY-MM-DD from the payload", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-14T12:00:00.000Z"))

    expect(resolveWeekStartDate("2026-06-07")).toBe("2026-06-07")
  })

  it.each([
    "2026-06-08",
    "2026-06-07T00:00:00Z",
    "2026-6-7",
    "2026-02-30",
    "",
    20260607,
    null,
  ])("rejects invalid weekStart %j", (weekStart) => {
    expect(() => resolveWeekStartDate(weekStart)).toThrow(WEEK_START_ERROR)
  })
})
