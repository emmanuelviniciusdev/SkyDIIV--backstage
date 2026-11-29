import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Unit tests for the weekly-outfits flow's run() orchestration.
 * Mocks the DB, repository, and dispatcher; dispatch batching itself is
 * covered separately in dispatch.test.ts.
 */

const { mockFindUsers, mockFilterWardrobe, mockBatchJSON } = vi.hoisted(() => ({
  mockFindUsers: vi.fn(),
  mockFilterWardrobe: vi.fn(),
  mockBatchJSON: vi.fn(),
}))

vi.mock("../../src/lib/db/client", () => ({
  getDb: vi.fn(() => ({})),
  resetDbClient: vi.fn(),
}))

vi.mock("../../src/lib/db/users.repository", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SqlUsersRepository: vi.fn(function (this: any) {
    this.findUsersWithOutfitPreferences = mockFindUsers
    this.filterUsersMeetingWeeklyOutfitWardrobeMinimum = mockFilterWardrobe
  }),
}))

vi.mock("../../src/lib/qstash", () => ({
  getQStashClient: vi.fn(() => ({ batchJSON: mockBatchJSON })),
}))

import { weeklyOutfitsFlow } from "../../src/flows/weekly-outfits.flow"

describe("weeklyOutfitsFlow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.WORKER_AI_WORKFLOWS_URL = "https://worker-ai-workflows.example.workers.dev"
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-07T08:00:00.000Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("is named weekly-outfits", () => {
    expect(weeklyOutfitsFlow.name).toBe("weekly-outfits")
  })

  it("returns dispatched: 0 and does not dispatch when no eligible users", async () => {
    mockFindUsers.mockResolvedValueOnce([])

    const result = await weeklyOutfitsFlow.run()

    expect(result).toEqual({ flow: "weekly-outfits", dispatched: 0 })
    expect(mockFilterWardrobe).not.toHaveBeenCalled()
    expect(mockBatchJSON).not.toHaveBeenCalled()
  })

  it("produces no QStash message when a user is under the wardrobe minimum", async () => {
    mockFindUsers.mockResolvedValueOnce([{ userId: "uuid-under-min" }])
    mockFilterWardrobe.mockResolvedValueOnce([])

    const result = await weeklyOutfitsFlow.run()

    expect(result).toEqual({ flow: "weekly-outfits", dispatched: 0 })
    expect(mockFilterWardrobe).toHaveBeenCalledWith([{ userId: "uuid-under-min" }])
    expect(mockBatchJSON).not.toHaveBeenCalled()
  })

  it("still publishes a QStash message when a user meets the wardrobe minimum", async () => {
    const eligibleUsers = [{ userId: "uuid-at-min" }]
    mockFindUsers.mockResolvedValueOnce(eligibleUsers)
    mockFilterWardrobe.mockResolvedValueOnce(eligibleUsers)
    mockBatchJSON.mockResolvedValueOnce([])

    const result = await weeklyOutfitsFlow.run()

    expect(result).toEqual({ flow: "weekly-outfits", dispatched: 1 })
    expect(mockFilterWardrobe).toHaveBeenCalledWith(eligibleUsers)
    expect(mockBatchJSON).toHaveBeenCalledOnce()
    const [messages] = mockBatchJSON.mock.calls[0] as [
      Array<{ url: string; body: { userId: string; weekStart: string } }>,
    ]
    expect(messages).toEqual([
      expect.objectContaining({
        url: "https://worker-ai-workflows.example.workers.dev/generate-weekly-outfits",
        body: { userId: "uuid-at-min", weekStart: "2026-06-07" },
      }),
    ])
  })

  it("dispatches eligible users and reports the count", async () => {
    const preferenceUsers = [{ userId: "uuid-1" }, { userId: "uuid-2" }]
    mockFindUsers.mockResolvedValueOnce(preferenceUsers)
    mockFilterWardrobe.mockResolvedValueOnce(preferenceUsers)
    mockBatchJSON.mockResolvedValueOnce([])

    const result = await weeklyOutfitsFlow.run()

    expect(result).toEqual({ flow: "weekly-outfits", dispatched: 2 })
    expect(mockFilterWardrobe).toHaveBeenCalledWith(preferenceUsers)
    expect(mockBatchJSON).toHaveBeenCalledOnce()
  })

  it("propagates errors from the user query", async () => {
    mockFindUsers.mockRejectedValueOnce(new Error("DB connection failed"))

    await expect(weeklyOutfitsFlow.run()).rejects.toThrow("DB connection failed")
  })
})
