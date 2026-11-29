import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mocks = vi.hoisted(() => ({
  buildPrompt: vi.fn(),
  executePrompt: vi.fn(),
  saveOutfits: vi.fn(),
  generateImage: vi.fn(),
  invalidateCache: vi.fn(),
  setNotification: vi.fn(),
  resetDbClients: vi.fn(),
  workflowHandler: null as WorkflowHandler | null,
  run: vi.fn(async (_name: string, fn: () => unknown) => fn()),
}))

type WorkflowHandler = (context: {
  requestPayload: unknown
  run: typeof mocks.run
}) => Promise<unknown>

vi.mock("@upstash/workflow/cloudflare", () => ({
  createWorkflow: vi.fn((handler: WorkflowHandler) => {
    mocks.workflowHandler = handler
    return { __workflow: true }
  }),
}))

vi.mock("../../src/lib/db/client", () => ({
  resetDbClients: mocks.resetDbClients,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/build-prompt", () => ({
  buildPromptStep: mocks.buildPrompt,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/execute-prompt", () => ({
  executePromptStep: mocks.executePrompt,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/save-outfits", () => ({
  saveOutfitsStep: mocks.saveOutfits,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/generate-images", () => ({
  generateImageStep: mocks.generateImage,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/invalidate-weekly-outfits-cache", () => ({
  invalidateWeeklyOutfitsCacheStep: mocks.invalidateCache,
}))

vi.mock("../../src/workflows/generate-weekly-outfits/steps/set-weekly-outfits-notification", () => ({
  setWeeklyOutfitsNotificationStep: mocks.setNotification,
}))

import { WEEK_START_ERROR } from "../../src/lib/week-start"
import "../../src/workflows/generate-weekly-outfits/workflow"

const USER_ID = "user-1"
const WEEK_START = "2026-06-07"

const promptData = {
  userId: USER_ID,
  weeklyOutfitPreferencesId: "prefs-1",
  location: "Rio de Janeiro",
  weekStartDate: WEEK_START,
  prompt: "prompt",
  dayWeatherByWeekday: {},
  validClothingItemIds: ["item-1"],
  pieceTypeById: {},
  wardrobeImageMap: {},
}

function runWorkflow(payload: unknown) {
  if (!mocks.workflowHandler) throw new Error("Workflow handler was not registered")
  return mocks.workflowHandler({ requestPayload: payload, run: mocks.run })
}

describe("generateWeeklyOutfitsWorkflow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.run.mockImplementation(async (_name: string, fn: () => unknown) => fn())
    mocks.buildPrompt.mockImplementation(async (userId: string, weekStartDate: string) => ({
      ...promptData,
      userId,
      weekStartDate,
    }))
    mocks.executePrompt.mockResolvedValue([])
    mocks.saveOutfits.mockResolvedValue([])
    mocks.generateImage.mockResolvedValue(false)
    mocks.invalidateCache.mockResolvedValue(undefined)
    mocks.setNotification.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("throws when userId is missing", async () => {
    await expect(runWorkflow({ weekStart: WEEK_START })).rejects.toThrow(
      "Workflow payload must include a non-empty userId",
    )
    expect(mocks.buildPrompt).not.toHaveBeenCalled()
  })

  it("fails the run when weekStart is present but not a UTC Sunday YYYY-MM-DD", async () => {
    await expect(runWorkflow({ userId: USER_ID, weekStart: "2026-06-08" })).rejects.toThrow(
      WEEK_START_ERROR,
    )
    expect(mocks.buildPrompt).not.toHaveBeenCalled()
    expect(mocks.resetDbClients).not.toHaveBeenCalled()
  })

  it("uses payload weekStart even when the run is delayed into the following week", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-14T12:00:00.000Z"))

    await runWorkflow({ userId: USER_ID, weekStart: WEEK_START })

    expect(mocks.buildPrompt).toHaveBeenCalledWith(USER_ID, WEEK_START)
    expect(mocks.invalidateCache).toHaveBeenCalledWith({
      userId: USER_ID,
      weekStartDate: WEEK_START,
    })
  })

  it("falls back to the current UTC Sunday when weekStart is absent", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-10T15:00:00.000Z"))

    await runWorkflow({ userId: USER_ID })

    expect(mocks.buildPrompt).toHaveBeenCalledWith(USER_ID, WEEK_START)
  })
})
