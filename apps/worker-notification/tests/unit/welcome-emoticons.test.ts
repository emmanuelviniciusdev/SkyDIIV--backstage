import { describe, it, expect } from "vitest"
import {
  WELCOME_INTRO_EMOTICON_IDS,
  welcomeEmoticonPublicPath,
  welcomeEmoticonSrc,
} from "../../src/workflows/email--welcome/templates/resend/welcome/emoticons"

describe("welcome intro emoticons", () => {
  it("lists design-system celebration emoticons in order", () => {
    expect(WELCOME_INTRO_EMOTICON_IDS).toEqual([
      "balloon",
      "party-popper",
      "confetti-ball",
      "wrapped-gift",
    ])
  })

  it("builds public asset urls on the app origin", () => {
    expect(welcomeEmoticonPublicPath("balloon")).toBe("/changelog/emoticons/kddi-balloon.gif")
    expect(welcomeEmoticonSrc("https://skydiiv.space/", "party-popper")).toBe(
      "https://skydiiv.space/changelog/emoticons/kddi-party-popper.gif",
    )
  })
})