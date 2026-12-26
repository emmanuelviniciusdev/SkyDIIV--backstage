import { describe, it, expect } from "vitest"
import { getWelcomeEmailCopy } from "../../src/workflows/email--welcome/templates/resend/welcome/copy"

const MARK = "ヾ( ˃ᴗ˂ )◞"

describe("welcome email copy", () => {
  it("renders en-US copy", () => {
    const copy = getWelcomeEmailCopy("en-US", "Jane")
    expect(copy.subject).toBe(`welcome to SkyDIIV ${MARK}`)
    expect(copy.greeting).toBe(`hey, Jane!! welcome to SkyDIIV ${MARK}`)
    expect(copy.intro).toContain("100000000000% brazilian")
    expect(copy.capabilitiesLead).toBe("through SkyDIIV, you'll be able to:")
    expect(copy.capabilities).toHaveLength(5)
    expect(copy.capabilities[0]).toBe("catalog your favorite pieces of clothing;")
    expect(copy.capabilities[1]).toBe("get complete contextual overviews of your closet;")
    expect(copy.capabilities[2]).toBe("get outfit suggestions for every day of the week;")
    expect(copy.closingLine).toBe("...and so many more new things are still on the way; so stay tuned!!!!")
    expect(copy.cta).toBe("access wardrobe →")
  })

  it("renders pt-BR copy", () => {
    const copy = getWelcomeEmailCopy("pt-BR", "Ana")
    expect(copy.subject).toBe(`bem-vindx ao SkyDIIV ${MARK}`)
    expect(copy.greeting).toBe(`olá, Ana!! bem-vindx ao SkyDIIV ${MARK}`)
    expect(copy.intro).toContain("guarda-roupa virtual, 100000000000% brasileira")
    expect(copy.capabilitiesLead).toBe("através do SkyDIIV, você poderá:")
    expect(copy.capabilities[1]).toBe("obter panoramas contextuais completos do seu guarda-roupa;")
    expect(copy.capabilities[3]).toContain("Enjoei s2 s2")
    expect(copy.closingLine).toBe("...e muitas outras novidades ainda estão por vir; então fique ligadx!!!!")
    expect(copy.cta).toBe("acessar guarda-roupa →")
  })

  it("renders es-PE copy", () => {
    const copy = getWelcomeEmailCopy("es-PE", "María")
    expect(copy.subject).toBe(`bienvenidx a SkyDIIV ${MARK}`)
    expect(copy.greeting).toBe(`hola, María!! bienvenidx a SkyDIIV ${MARK}`)
    expect(copy.intro).toContain("clóset virtual, 100000000000% brasileña")
    expect(copy.capabilitiesLead).toBe("a través de SkyDIIV, podrás:")
    expect(copy.closingLine).toBe("...y todavía se vienen muchas novedades más; así que estate atentx!!!!")
    expect(copy.cta).toBe("acceder al guardarropa →")
  })

  it("omits the name when firstName is missing", () => {
    expect(getWelcomeEmailCopy("en-US").greeting).toBe(`hey!! welcome to SkyDIIV ${MARK}`)
    expect(getWelcomeEmailCopy("pt-BR").greeting).toBe(`olá!! bem-vindx ao SkyDIIV ${MARK}`)
  })
})
