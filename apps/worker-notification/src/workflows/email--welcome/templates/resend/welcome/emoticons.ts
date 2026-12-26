/**
 * KDDI emoticon ids from the SkyDIIV design system (skydiiv-ui).
 * Public GIFs live at `/changelog/emoticons/kddi-<id>.gif` on the app origin.
 */
export const WELCOME_INTRO_EMOTICON_IDS = [
  "balloon",
  "party-popper",
  "confetti-ball",
  "wrapped-gift",
] as const

export type WelcomeIntroEmoticonId = (typeof WELCOME_INTRO_EMOTICON_IDS)[number]

export function welcomeEmoticonPublicPath(id: WelcomeIntroEmoticonId): string {
  return `/changelog/emoticons/kddi-${id}.gif`
}

export function welcomeEmoticonSrc(appUrl: string, id: WelcomeIntroEmoticonId): string {
  const base = appUrl.replace(/\/+$/, "")
  return `${base}${welcomeEmoticonPublicPath(id)}`
}