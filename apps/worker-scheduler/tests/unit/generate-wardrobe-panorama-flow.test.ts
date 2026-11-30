import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  mockFindUsers,
  mockFilterPanorama,
  mockFilterUsers,
  mockPendingOutboxUserIds,
  mockBatchJSON,
} = vi.hoisted(() => ({
  mockFindUsers: vi.fn(),
  mockFilterPanorama: vi.fn(),
  mockFilterUsers: vi.fn(),
  mockPendingOutboxUserIds: vi.fn(),
  mockBatchJSON: vi.fn(),
}))

vi.mock("../../src/lib/db/client", () => ({
  getDb: vi.fn(() => ({})),
  resetDbClient: vi.fn(),
}))

vi.mock("../../src/lib/db/users.repository", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SqlUsersRepository: vi.fn(function (this: any) {
    this.findUsersWithWardrobeSizeAtLeast = mockFindUsers
    this.filterUsersWithExistingWardrobePanorama = mockFilterPanorama
  }),
}))

vi.mock("../../src/lib/db/outbox-events.repository", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SqlOutboxEventsRepository: vi.fn(function (this: any) {
    this.findPendingGenerateWardrobePanoramaUserIds = mockPendingOutboxUserIds
  }),
}))

vi.mock("../../src/lib/qstash", () => ({
  getQStashClient: vi.fn(() => ({ batchJSON: mockBatchJSON })),
}))

vi.mock("../../src/lib/cache/wardrobe-panorama-cache", () => ({
  filterUsersWithWardrobeUpdateCheck: mockFilterUsers,
}))

import {
  generateWardrobePanoramaFlow,
  MIN_WARDROBE_PANORAMA_PIECES,
} from "../../src/flows/generate-wardrobe-panorama.flow"

describe("generateWardrobePanoramaFlow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.WORKER_AI_WORKFLOWS_URL = "https://worker-ai-workflows.example.workers.dev"
    mockFilterPanorama.mockImplementation(async (users) => users)
    mockFilterUsers.mockImplementation(async (users) => users)
    mockPendingOutboxUserIds.mockResolvedValue([])
  })

  it("is named generate-wardrobe-panorama", () => {
    expect(generateWardrobePanoramaFlow.name).toBe("generate-wardrobe-panorama")
  })

  it("queries users with at least 15 clothing items", async () => {
    mockFindUsers.mockResolvedValueOnce([])

    await generateWardrobePanoramaFlow.run()

    expect(MIN_WARDROBE_PANORAMA_PIECES).toBe(15)
    expect(mockFindUsers).toHaveBeenCalledWith(15)
  })

  it("returns dispatched: 0 and does not dispatch when no eligible users", async () => {
    mockFindUsers.mockResolvedValueOnce([])

    const result = await generateWardrobePanoramaFlow.run()

    expect(result).toEqual({ flow: "generate-wardrobe-panorama", dispatched: 0 })
    expect(mockFindUsers).toHaveBeenCalledWith(15)
    expect(mockFilterPanorama).not.toHaveBeenCalled()
    expect(mockFilterUsers).not.toHaveBeenCalled()
    expect(mockBatchJSON).not.toHaveBeenCalled()
  })

  it("returns dispatched: 0 when no users have an existing panorama", async () => {
    mockFindUsers.mockResolvedValueOnce([{ userId: "uuid-1" }, { userId: "uuid-2" }])
    mockFilterPanorama.mockResolvedValueOnce([])

    const result = await generateWardrobePanoramaFlow.run()

    expect(result).toEqual({ flow: "generate-wardrobe-panorama", dispatched: 0 })
    expect(mockFilterPanorama).toHaveBeenCalledWith([{ userId: "uuid-1" }, { userId: "uuid-2" }])
    expect(mockFilterUsers).not.toHaveBeenCalled()
    expect(mockBatchJSON).not.toHaveBeenCalled()
  })

  it("returns dispatched: 0 when no users have the wardrobe update marker", async () => {
    mockFindUsers.mockResolvedValueOnce([{ userId: "uuid-1" }, { userId: "uuid-2" }])
    mockFilterUsers.mockResolvedValueOnce([])

    const result = await generateWardrobePanoramaFlow.run()

    expect(result).toEqual({ flow: "generate-wardrobe-panorama", dispatched: 0 })
    expect(mockFindUsers).toHaveBeenCalledWith(15)
    expect(mockFilterUsers).toHaveBeenCalledWith([{ userId: "uuid-1" }, { userId: "uuid-2" }])
    expect(mockBatchJSON).not.toHaveBeenCalled()
  })

  it("does not dispatch users who already have a PENDING generate-wardrobe-panorama outbox event", async () => {
    mockFindUsers.mockResolvedValueOnce([{ userId: "uuid-1" }, { userId: "uuid-2" }])
    mockPendingOutboxUserIds.mockResolvedValueOnce(["uuid-2"])

    const result = await generateWardrobePanoramaFlow.run()

    expect(result).toEqual({ flow: "generate-wardrobe-panorama", dispatched: 1 })
    expect(mockBatchJSON).toHaveBeenCalledOnce()
    expect(mockBatchJSON.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ body: { userId: "uuid-1" } }),
    ])
  })

  it("dispatches only users with an existing panorama and the wardrobe update marker", async () => {
    const eligibleUsers = [{ userId: "uuid-1" }, { userId: "uuid-2" }]
    mockFindUsers.mockResolvedValueOnce(eligibleUsers)
    mockFilterPanorama.mockResolvedValueOnce([{ userId: "uuid-2" }])
    mockFilterUsers.mockResolvedValueOnce([{ userId: "uuid-2" }])
    mockBatchJSON.mockResolvedValueOnce([])

    const result = await generateWardrobePanoramaFlow.run()

    expect(result).toEqual({ flow: "generate-wardrobe-panorama", dispatched: 1 })
    expect(mockFindUsers).toHaveBeenCalledWith(15)
    expect(mockFilterPanorama).toHaveBeenCalledWith(eligibleUsers)
    expect(mockFilterUsers).toHaveBeenCalledWith([{ userId: "uuid-2" }])
    expect(mockBatchJSON).toHaveBeenCalledOnce()
  })

  it("propagates errors from the user query", async () => {
    mockFindUsers.mockRejectedValueOnce(new Error("DB connection failed"))

    await expect(generateWardrobePanoramaFlow.run()).rejects.toThrow("DB connection failed")
    expect(mockFindUsers).toHaveBeenCalledWith(15)
  })
})
