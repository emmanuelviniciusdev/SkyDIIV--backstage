import type postgres from "postgres"

/**
 * SkyDIIV web 2.3.0 weekly-outfit wardrobe minimum.
 * Counts `domains.source` (`top`, `bottom`, `footwear`), not the display name.
 * Outerwear, dresses, and accessories do not count.
 */
export const WEEKLY_OUTFIT_WARDROBE_MINIMUM = {
  top: 4,
  bottom: 2,
  footwear: 1,
} as const

/**
 * A user eligible for weekly outfit generation.
 * Eligibility is the dek / encrypted_columns filter in findUsersWithOutfitPreferences
 * plus the wardrobe minimum in filterUsersMeetingWeeklyOutfitWardrobeMinimum.
 */
export interface EligibleUser {
  userId: string
}

export interface UsersRepository {
  findUsersWithOutfitPreferences(): Promise<EligibleUser[]>
  filterUsersMeetingWeeklyOutfitWardrobeMinimum(users: EligibleUser[]): Promise<EligibleUser[]>
}

interface PreferencesRow {
  user_id: string
}

/**
 * Queries users eligible for weekly outfit generation.
 * Legacy rows (`dek` is null) still need a non-empty location and routine.
 * Sealed rows qualify when `encrypted_columns` contains both fields.
 * Unset location or routine is stored as NULL and omitted from that array.
 * This query does not decrypt preference rows.
 */
export class SqlUsersRepository implements UsersRepository {
  constructor(private readonly db: postgres.Sql) {}

  async findUsersWithOutfitPreferences(): Promise<EligibleUser[]> {
    const rows = await this.db<PreferencesRow[]>`
      SELECT user_id
      FROM weekly_outfit_preferences
      WHERE
        location IS NOT NULL
        AND routine_description IS NOT NULL
        AND (
          (
            dek IS NULL
            AND location <> ''
            AND routine_description <> ''
          )
          OR (
            dek IS NOT NULL
            AND encrypted_columns @> ARRAY['location', 'routine_description']::text[]
          )
        )
    `

    return rows.map((row) => ({ userId: row.user_id }))
  }

  /**
   * Keeps users whose wardrobe meets the SkyDIIV web 2.3.0 weekly-outfit
   * minimum (4 tops, 2 bottoms, 1 footwear). Counts `domains.source` via
   * `clothing_items.piece_type_id`, not the domain display name.
   * Outerwear, dresses, accessories, and untyped pieces do not count.
   */
  async filterUsersMeetingWeeklyOutfitWardrobeMinimum(
    users: EligibleUser[],
  ): Promise<EligibleUser[]> {
    if (users.length === 0) return []

    const userIds = users.map((user) => user.userId)
    const rows = await this.db<{ user_id: string }[]>`
      SELECT ci.user_id
      FROM clothing_items ci
      JOIN domains pt ON pt.id = ci.piece_type_id
      WHERE ci.user_id IN ${this.db(userIds)}
      GROUP BY ci.user_id
      HAVING
        COUNT(*) FILTER (WHERE pt.source = 'top') >= ${WEEKLY_OUTFIT_WARDROBE_MINIMUM.top}
        AND COUNT(*) FILTER (WHERE pt.source = 'bottom') >= ${WEEKLY_OUTFIT_WARDROBE_MINIMUM.bottom}
        AND COUNT(*) FILTER (WHERE pt.source = 'footwear') >= ${WEEKLY_OUTFIT_WARDROBE_MINIMUM.footwear}
    `

    const eligibleIds = new Set(rows.map((row) => row.user_id))
    return users.filter((user) => eligibleIds.has(user.userId))
  }

  /**
   * Finds users that have at least `minCount` clothing items in their wardrobe.
   * Returns an array of EligibleUser objects ({ userId }).
   */
  async findUsersWithWardrobeSizeAtLeast(minCount: number): Promise<EligibleUser[]> {
    const rows = await this.db<{ user_id: string; cnt: number }[]>`
      SELECT ci.user_id, COUNT(*) AS cnt
      FROM clothing_items ci
      GROUP BY ci.user_id
      HAVING COUNT(*) >= ${minCount}
    `

    return rows.map((r) => ({ userId: r.user_id }))
  }

  /**
   * Keeps users who already have a `wardrobe_panorama` row.
   * First generation is published by the web app via outbox; Thursday only
   * regenerates existing panoramas so the same user is not dispatched twice.
   */
  async filterUsersWithExistingWardrobePanorama(users: EligibleUser[]): Promise<EligibleUser[]> {
    if (users.length === 0) return []

    const userIds = users.map((user) => user.userId)
    const rows = await this.db<{ user_id: string }[]>`
      SELECT user_id
      FROM wardrobe_panorama
      WHERE user_id IN ${this.db(userIds)}
    `

    const existingIds = new Set(rows.map((row) => row.user_id))
    return users.filter((user) => existingIds.has(user.userId))
  }
}
