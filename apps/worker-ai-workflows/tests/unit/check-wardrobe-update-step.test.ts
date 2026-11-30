import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mocks = vi.hoisted(() => ({
  hasWardrobeUpdateCheck: vi.fn(),
  existsForUser: vi.fn(),
}))

vi.mock("../../src/lib/cache/wardrobe-panorama-cache", () => ({
  hasWardrobeUpdateCheck: mocks.hasWardrobeUpdateCheck,
}))

vi.mock("../../src/lib/db/client", () => ({
  getReadDb: vi.fn(() => ({})),
}))

vi.mock("../../src/lib/db/wardrobe-panorama.repository", () => ({
  SqlWardrobePanoramaRepository: vi.fn(function (this: {
    existsForUser: typeof mocks.existsForUser
  }) {
    this.existsForUser = mocks.existsForUser
  }),
}))

import { checkWardrobeUpdateStep } from "../../src/workflows/generate-wardrobe-panorama/steps/check-wardrobe-update"

describe("checkWardrobeUpdateStep", () => {
  beforeEach(() => {
    mocks.hasWardrobeUpdateCheck.mockReset()
    mocks.existsForUser.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns true when the wardrobe update marker exists without querying the panorama", async () => {
    mocks.hasWardrobeUpdateCheck.mockResolvedValue(true)

    await expect(checkWardrobeUpdateStep("user-1")).resolves.toBe(true)
    expect(mocks.hasWardrobeUpdateCheck).toHaveBeenCalledWith("user-1")
    expect(mocks.existsForUser).not.toHaveBeenCalled()
  })

  it("returns true when the marker is missing and no panorama exists yet", async () => {
    mocks.hasWardrobeUpdateCheck.mockResolvedValue(false)
    mocks.existsForUser.mockResolvedValue(false)

    await expect(checkWardrobeUpdateStep("user-1")).resolves.toBe(true)
    expect(mocks.existsForUser).toHaveBeenCalledWith("user-1")
  })

  it("returns false when the marker is missing and a panorama already exists", async () => {
    mocks.hasWardrobeUpdateCheck.mockResolvedValue(false)
    mocks.existsForUser.mockResolvedValue(true)

    await expect(checkWardrobeUpdateStep("user-1")).resolves.toBe(false)
    expect(mocks.existsForUser).toHaveBeenCalledWith("user-1")
  })
})
