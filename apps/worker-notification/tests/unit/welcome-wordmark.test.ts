import { describe, it, expect } from "vitest"
import { buildWordmarkHtml, LOGO_HASH, LOGO_LETTER_GRADIENTS } from "../../src/workflows/email--welcome/templates/resend/welcome/wordmark"

describe("welcome email wordmark", () => {
  it("renders the design-system hash and mixed-case letters", () => {
    const html = buildWordmarkHtml("Inter, sans-serif")
    expect(LOGO_HASH.ch).toBe("#")
    expect(LOGO_LETTER_GRADIENTS.map((letter) => letter.ch).join("")).toBe("SkyDIIV")
    expect(html).toContain(">#</span>")
    expect(html).toContain("font-size:0.65em")
    expect(html).toContain("text-transform:none")
    expect(html).toContain("font-weight:500")
    expect(html).toContain("font-size:32px")
    expect(html).toContain("aria-label=\"SkyDIIV\"")
  })
})
