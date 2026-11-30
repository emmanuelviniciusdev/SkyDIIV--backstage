import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  SqlUsersRepository,
  WEEKLY_OUTFIT_WARDROBE_MINIMUM,
} from "../../src/lib/db/users.repository"

function flattenSql(mockDb: ReturnType<typeof vi.fn>): string {
  return mockDb.mock.calls
    .flatMap((call) => {
      const first = call[0]
      if (Array.isArray(first)) return first.filter((part): part is string => typeof part === "string")
      return []
    })
    .join(" ")
}

function makeSqlMock(rows: unknown[] = []): ReturnType<typeof vi.fn> {
  return vi.fn().mockImplementation((first: unknown) => {
    // postgres.js helper form: sql(ids) used for `IN ${this.db(userIds)}`
    if (Array.isArray(first) && !Object.prototype.hasOwnProperty.call(first, "raw")) {
      return first
    }
    return Promise.resolve(rows)
  })
}

describe("SqlUsersRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe("findUsersWithOutfitPreferences", () => {
    it("returns mapped EligibleUser list when preferences rows exist", async () => {
      const mockRows = [
        { user_id: "user-uuid-1" },
        { user_id: "user-uuid-2" },
        { user_id: "user-uuid-3" },
      ]

      const mockDb = vi.fn().mockResolvedValue(mockRows)
      // postgres tagged-template calls the function with template parts + values
      mockDb.mockImplementation(() => Promise.resolve(mockRows))

      const repo = new SqlUsersRepository(mockDb as never)
      const result = await repo.findUsersWithOutfitPreferences()

      expect(result).toHaveLength(3)
      expect(result[0]).toEqual({ userId: "user-uuid-1" })
      expect(result[1]).toEqual({ userId: "user-uuid-2" })
      expect(result[2]).toEqual({ userId: "user-uuid-3" })
    })

    it("returns empty array when no preferences rows exist", async () => {
      const mockDb = vi.fn().mockImplementation(() => Promise.resolve([]))

      const repo = new SqlUsersRepository(mockDb as never)
      const result = await repo.findUsersWithOutfitPreferences()

      expect(result).toEqual([])
    })

    it("selects sealed complete rows and excludes sealed or legacy rows that are not opted in", async () => {
      const mockDb = makeSqlMock([{ user_id: "sealed-user" }])
      const repo = new SqlUsersRepository(mockDb as never)

      const result = await repo.findUsersWithOutfitPreferences()

      expect(result).toEqual([{ userId: "sealed-user" }])
      const sql = flattenSql(mockDb)
      expect(sql).toContain("dek IS NULL")
      expect(sql).toContain("location <> ''")
      expect(sql).toContain("routine_description <> ''")
      expect(sql).toContain("dek IS NOT NULL")
      expect(sql).toContain("encrypted_columns @> ARRAY['location', 'routine_description']::text[]")
      expect(sql).not.toMatch(/decrypt/i)
    })
  })

  describe("filterUsersMeetingWeeklyOutfitWardrobeMinimum", () => {
    it("returns empty and does not query when given no users", async () => {
      const mockDb = makeSqlMock()
      const repo = new SqlUsersRepository(mockDb as never)

      const result = await repo.filterUsersMeetingWeeklyOutfitWardrobeMinimum([])

      expect(result).toEqual([])
      expect(mockDb).not.toHaveBeenCalled()
    })

    it("keeps only users whose wardrobe query returned a row", async () => {
      const mockDb = makeSqlMock([{ user_id: "uuid-at-min" }])
      const repo = new SqlUsersRepository(mockDb as never)

      const result = await repo.filterUsersMeetingWeeklyOutfitWardrobeMinimum([
        { userId: "uuid-under-min" },
        { userId: "uuid-at-min" },
      ])

      expect(result).toEqual([{ userId: "uuid-at-min" }])
    })

    it("counts piece types by domains.source and applies the web 2.3.0 minimum", async () => {
      const mockDb = makeSqlMock([{ user_id: "uuid-at-min" }])
      const repo = new SqlUsersRepository(mockDb as never)

      await repo.filterUsersMeetingWeeklyOutfitWardrobeMinimum([{ userId: "uuid-at-min" }])

      const sql = flattenSql(mockDb)
      expect(sql).toContain("JOIN domains pt ON pt.id = ci.piece_type_id")
      expect(sql).toContain("pt.source = 'top'")
      expect(sql).toContain("pt.source = 'bottom'")
      expect(sql).toContain("pt.source = 'footwear'")
      expect(sql).not.toMatch(/pt\.name/)
      expect(sql).not.toMatch(/'outerwear'/)
      expect(sql).not.toMatch(/'dress'/)
      expect(sql).not.toMatch(/'accessory'/)

      const interpolated = mockDb.mock.calls.flatMap((call) => {
        const first = call[0]
        if (Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, "raw")) {
          return call.slice(1)
        }
        return []
      })
      expect(interpolated).toContainEqual(["uuid-at-min"])
      expect(interpolated).toContain(WEEKLY_OUTFIT_WARDROBE_MINIMUM.top)
      expect(interpolated).toContain(WEEKLY_OUTFIT_WARDROBE_MINIMUM.bottom)
      expect(interpolated).toContain(WEEKLY_OUTFIT_WARDROBE_MINIMUM.footwear)
      expect(WEEKLY_OUTFIT_WARDROBE_MINIMUM).toEqual({ top: 4, bottom: 2, footwear: 1 })
    })
  })

  describe("filterUsersWithExistingWardrobePanorama", () => {
    it("returns empty and does not query when given no users", async () => {
      const mockDb = makeSqlMock()
      const repo = new SqlUsersRepository(mockDb as never)

      const result = await repo.filterUsersWithExistingWardrobePanorama([])

      expect(result).toEqual([])
      expect(mockDb).not.toHaveBeenCalled()
    })

    it("keeps only users who already have a wardrobe_panorama row", async () => {
      const mockDb = makeSqlMock([{ user_id: "uuid-with-panorama" }])
      const repo = new SqlUsersRepository(mockDb as never)

      const result = await repo.filterUsersWithExistingWardrobePanorama([
        { userId: "uuid-first-gen" },
        { userId: "uuid-with-panorama" },
      ])

      expect(result).toEqual([{ userId: "uuid-with-panorama" }])
      const sql = flattenSql(mockDb)
      expect(sql).toMatch(/FROM wardrobe_panorama/)
      expect(sql).toMatch(/WHERE user_id IN/)
    })
  })
})
