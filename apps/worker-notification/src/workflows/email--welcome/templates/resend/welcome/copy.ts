import type { Locale } from "../../../../../lib/i18n/config"

const WELCOME_MARK = "ヾ( ˃ᴗ˂ )◞"

export interface WelcomeEmailCopy {
  /** "bem-vindx ao SkyDIIV ヾ( ˃ᴗ˂ )◞" */
  subject: string
  /** "olá, Ana!! bem-vindx ao SkyDIIV ヾ( ˃ᴗ˂ )◞" */
  greeting: string
  intro: string
  capabilitiesLead: string
  capabilities: string[]
  closingLine: string
  cta: string
}

function greeting(prefix: string, welcome: string, firstName?: string): string {
  const name = firstName?.trim()
  const hello = name ? `${prefix}, ${name}!!` : `${prefix}!!`
  return `${hello} ${welcome} ${WELCOME_MARK}`
}

export function getWelcomeEmailCopy(locale: Locale, firstName?: string): WelcomeEmailCopy {
  switch (locale) {
    case "en-US":
      return {
        subject: `welcome to SkyDIIV ${WELCOME_MARK}`,
        greeting: greeting("hey", "welcome to SkyDIIV", firstName),
        intro:
          "congrats, you're one of the first people to get exclusive access to our virtual closet platform, 100000000000% brazilian and centered around conscious consumption.",
        capabilitiesLead: "through SkyDIIV, you'll be able to:",
        capabilities: [
          "catalog your favorite pieces of clothing;",
          "get complete contextual overviews of your closet;",
          "get outfit suggestions for every day of the week;",
          "get shopping suggestions from brazilian thrift sites (like Enjoei s2 s2);",
          "put together endless outfit combinations using pieces from your own closet, through an exclusive board designed exclusively for that.",
        ],
        closingLine: "...and so many more new things are still on the way; so stay tuned!!!!",
        cta: "access wardrobe →",
      }
    case "es-PE":
      return {
        subject: `bienvenidx a SkyDIIV ${WELCOME_MARK}`,
        greeting: greeting("hola", "bienvenidx a SkyDIIV", firstName),
        intro:
          "felicidades, eres una de las primeras personas en tener acceso exclusivo a nuestra plataforma de clóset virtual, 100000000000% brasileña y centrada en el consumo consciente.",
        capabilitiesLead: "a través de SkyDIIV, podrás:",
        capabilities: [
          "catalogar tus prendas de ropa favoritas;",
          "obtener panoramas contextuales completos de tu clóset;",
          "obtener sugerencias de outfits para cada día de la semana;",
          "obtener sugerencias de compra en páginas de ropa de segunda brasileñas (como Enjoei s2 s2);",
          "armar infinitas combinaciones de outfits usando las propias prendas de tu clóset, a través de un board exclusivo, pensado exclusivamente para eso.",
        ],
        closingLine: "...y todavía se vienen muchas novedades más; así que estate atentx!!!!",
        cta: "acceder al guardarropa →",
      }
    case "pt-BR":
    default:
      return {
        subject: `bem-vindx ao SkyDIIV ${WELCOME_MARK}`,
        greeting: greeting("olá", "bem-vindx ao SkyDIIV", firstName),
        intro:
          "parabéns, você é uma das primeiras pessoas a ter acesso exclusivo a nossa plataforma de guarda-roupa virtual, 100000000000% brasileira e centrada em consumo consciente.",
        capabilitiesLead: "através do SkyDIIV, você poderá:",
        capabilities: [
          "catalogar suas peças de roupa favoritas;",
          "obter panoramas contextuais completos do seu guarda-roupa;",
          "obter sugestões de outfits para cada dia da semana;",
          "obter sugestões de compra em sites de brechós brasileiros (como o Enjoei s2 s2);",
          "montar infinitas combinações de outfits usando as próprias peças do seu guarda-roupa, através de um board exclusivo, pensado exclusivamente para isso.",
        ],
        closingLine: "...e muitas outras novidades ainda estão por vir; então fique ligadx!!!!",
        cta: "acessar guarda-roupa →",
      }
  }
}
