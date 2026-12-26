import { describe, it, expect } from "vitest"
import { renderWelcomeEmail } from "../../src/workflows/email--welcome/templates/resend/welcome/index"

describe("renderWelcomeEmail", () => {
  it("uses a locale-specific welcome subject", () => {
    const mark = "ヾ( ˃ᴗ˂ )◞"
    expect(renderWelcomeEmail({ locale: "pt-BR", firstName: "Jane", appUrl: "https://skydiiv.space" }).subject).toBe(
      `bem-vindx ao SkyDIIV ${mark}`,
    )
    expect(renderWelcomeEmail({ locale: "es-PE", firstName: "Jane", appUrl: "https://skydiiv.space" }).subject).toBe(
      `bienvenidx a SkyDIIV ${mark}`,
    )
    expect(renderWelcomeEmail({ locale: "en-US", firstName: "Jane", appUrl: "https://skydiiv.space" }).subject).toBe(
      `welcome to SkyDIIV ${mark}`,
    )
  })

  it("renders en-US body copy and CTA to /home", () => {
    const { html, text } = renderWelcomeEmail({
      locale: "en-US",
      firstName: "Jane",
      appUrl: "https://skydiiv.space/",
    })
    expect(html).toContain("color:#9E988C")
    expect(html).toContain("font-weight:500")
    expect(html).toContain("font-size:14px")
    expect(html).toContain("line-height:1.625")
    expect(html).toContain("<br />+ get outfit suggestions")
    expect(html).toContain("/changelog/grain-page.png")
    expect(html).toContain("background-size:90px 90px")
    expect(html).toContain('class="email-text"')
    expect(html).toContain("#AC7C76")
    expect(html).toContain("#C8CCD2")
    expect(html).toContain(">#</span>")
    expect(html).toContain(">S</span>")
    expect(html).toContain("font-size:32px")
    expect(html).toContain("Inter:wght@400;500")
    expect(html).toContain("background-color:#50748C")
    expect(html).not.toContain("cid:")
    expect(html).toContain("hey, Jane!! welcome to ")
    expect(html).toContain('<span class="email-brand" style="text-transform:none;">SkyDIIV</span>')
    expect(html).toContain("https://skydiiv.space/changelog/emoticons/kddi-balloon.gif")
    expect(html).toContain("kddi-party-popper.gif")
    expect(html).toContain("kddi-confetti-ball.gif")
    expect(html).toContain("kddi-wrapped-gift.gif")
    expect(html).toContain('class="email-text email-emoticons"')
    expect(html.indexOf("100000000000% brazilian")).toBeLessThan(html.indexOf("kddi-balloon.gif"))
    expect(html.indexOf("kddi-wrapped-gift.gif")).toBeLessThan(html.indexOf("through "))
    expect(html).toContain("100000000000% brazilian")
    expect(html).toContain("through <span class=\"email-brand\" style=\"text-transform:none;\">SkyDIIV</span>, you&#39;ll be able to:")
    expect(html).toContain("+ catalog your favorite pieces of clothing;")
    expect(html).toContain('href="https://www.enjoei.com.br"')
    expect(html).toContain(`>enjoei</a> s2 s2`)
    expect(html).toContain("color:#9E988C;text-decoration:underline;\">enjoei</a>")
    expect(html).not.toContain("border-bottom:1px solid #6C92AB")
    expect(text).toContain("enjoei (https://www.enjoei.com.br)")
    expect(html).toContain("so stay tuned!!!!")
    expect(text).toContain("so stay tuned!!!!")
    expect(text).toContain("+ get outfit suggestions for every day of the week")
    expect(html).toContain("access wardrobe →")
    expect(html.indexOf("access wardrobe →")).toBeLessThan(html.indexOf("HAPPPYYYYY"))
    expect(html).toContain("HAPPPYYYYY")
    expect(html).toContain("Apple Braille")
    expect(text).toContain("HAPPPYYYYY")
    expect(html).toContain('href="https://skydiiv.space/home"')
    expect(html).toContain("<title>welcome to SkyDIIV ヾ( ˃ᴗ˂ )◞</title>")
    expect(text).toContain("welcome to SkyDIIV ヾ( ˃ᴗ˂ )◞")
    expect(text).not.toContain("— skydiiv")
  })

  it("renders pt-BR body copy", () => {
    const { html } = renderWelcomeEmail({
      locale: "pt-BR",
      firstName: "Ana",
      appUrl: "https://skydiiv.space",
    })
    expect(html).toContain("olá, Ana!! bem-vindx ao ")
    expect(html).toContain('<span class="email-brand" style="text-transform:none;">SkyDIIV</span>')
    expect(html).toContain("100000000000% brasileira")
    expect(html).toContain("através do <span class=\"email-brand\" style=\"text-transform:none;\">SkyDIIV</span>, você poderá:")
    expect(html).toContain("fique ligadx!!!!")
    expect(html).toContain("acessar guarda-roupa →")
    expect(html).toContain('href="https://www.enjoei.com.br"')
    expect(html.indexOf("acessar guarda-roupa →")).toBeLessThan(html.indexOf("HAPPPYYYYY"))
  })

  it("escapes HTML in the first name", () => {
    const { html } = renderWelcomeEmail({
      locale: "en-US",
      firstName: '<script>alert("x")</script>',
      appUrl: "https://skydiiv.space",
    })
    expect(html).not.toContain("<script>alert")
    expect(html).toContain("&lt;script&gt;")
  })
})
