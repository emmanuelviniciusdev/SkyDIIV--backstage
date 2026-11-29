import { describe, it, expect, vi, afterEach } from "vitest"
import { getCurrentWeekStartDate } from "../../src/lib/week-start"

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
    vi.setSystemTime(new Date("2026-06-07T08:00:00.000Z"))

    expect(getCurrentWeekStartDate()).toBe("2026-06-07")
  })

  it("stays on that week's Sunday when a Sunday job runs late on Monday UTC", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-08T02:00:00.000Z"))

    expect(getCurrentWeekStartDate()).toBe("2026-06-07")
  })
})
