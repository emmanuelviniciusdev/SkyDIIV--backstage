import type { Locale } from "../../../../../lib/i18n/config"
import { getWelcomeEmailCopy, type WelcomeEmailCopy } from "./copy"
import { WELCOME_INTRO_EMOTICON_IDS, welcomeEmoticonSrc } from "./emoticons"
import { WELCOME_FIGURE } from "./figure"
import { C, GRAIN, RADIUS, SPACE, TYPE, grainSrc } from "./tokens"
import { buildWordmarkHtml } from "./wordmark"

export interface WelcomeEmailInput {
  locale: Locale
  firstName?: string
  appUrl: string
}

export interface WelcomeEmailContent {
  subject: string
  html: string
  text: string
}

const FONT_CSS = TYPE.fontFamily
/** Matches body font-size — same visual size as a line of text. */
const EMOTICON_SIZE_PX = 14
/** Braille art needs a font that draws U+2800 as a blank cell, not a dotted box. */
const FIGURE_FONT_CSS = "'Apple Braille', 'Apple Symbols', monospace"
const BRAND_NAME = "SkyDIIV"
const BRAND_HTML = `<span class="email-brand" style="text-transform:none;">${BRAND_NAME}</span>`
const ENJOEI_NAME = "Enjoei"
const ENJOEI_URL = "https://www.enjoei.com.br"
const ENJOEI_HTML = `<a href="${ENJOEI_URL}" target="_blank" rel="noopener noreferrer" class="email-link" style="color:${C.mutedForeground};text-decoration:underline;">enjoei</a>`

const TEXT_STYLE = [
  `margin:0 0 ${SPACE[2]} 0`,
  `font-family:${FONT_CSS}`,
  `font-size:${TYPE.body.fontSize}`,
  `font-weight:${TYPE.body.fontWeight}`,
  `letter-spacing:${TYPE.body.letterSpacing}`,
  `line-height:${TYPE.body.lineHeight}`,
  `color:${C.mutedForeground}`,
  `text-transform:lowercase`,
].join(";")

function buildTextParagraphHtml(content: string, margin = `0 0 ${SPACE[2]} 0`): string {
  const style = TEXT_STYLE.replace(`margin:0 0 ${SPACE[2]} 0`, `margin:${margin}`)
  return `<p class="email-text" style="${style};">${renderCopyHtml(content)}</p>`
}

/** Escapes copy; preserves SkyDIIV spelling and links enjoei (lowercase + underline) in HTML bodies. */
function renderCopyHtml(content: string): string {
  return escapeHtml(content).split(BRAND_NAME).join(BRAND_HTML).split(ENJOEI_NAME).join(ENJOEI_HTML)
}

function renderCopyPlain(content: string): string {
  return content.replaceAll(ENJOEI_NAME, `enjoei (${ENJOEI_URL})`)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function buildPlainText(copy: WelcomeEmailCopy, ctaUrl: string): string {
  const line = (content: string) => renderCopyPlain(content)
  return [
    copy.subject,
    "",
    line(copy.greeting),
    "",
    line(copy.intro),
    "",
    line(copy.capabilitiesLead),
    "",
    ...copy.capabilities.map((item) => `+ ${line(item)}`),
    "",
    line(copy.closingLine),
    "",
    `${copy.cta}: ${ctaUrl}`,
    "",
    WELCOME_FIGURE,
  ].join("\n")
}

function buildHeaderHtml(): string {
  const wordmark = buildWordmarkHtml(FONT_CSS)
  return `<p class="email-text" style="margin:0 0 ${SPACE[4]} 0;font-family:${FONT_CSS};color:${C.foreground};">${wordmark}</p>`
}

function buildFigureHtml(): string {
  return `<pre class="email-figure" style="margin:${SPACE[1]} 0 0 0;font-family:${FIGURE_FONT_CSS};font-size:${TYPE.body.fontSize};font-weight:${TYPE.body.fontWeight};line-height:16px;color:${C.mutedForeground};text-transform:none;white-space:pre;letter-spacing:0;">${escapeHtml(WELCOME_FIGURE)}</pre>`
}

function buildIntroEmoticonsHtml(appUrl: string): string {
  const imgStyle = [
    "display:inline-block",
    "margin:0 6px 0 0",
    "vertical-align:-3px",
    "border:0",
    "image-rendering:pixelated",
    "text-transform:none",
  ].join(";")
  const imgs = WELCOME_INTRO_EMOTICON_IDS.map((id) => {
    const src = escapeHtml(welcomeEmoticonSrc(appUrl, id))
    return `<img src="${src}" alt="" width="${EMOTICON_SIZE_PX}" height="${EMOTICON_SIZE_PX}" style="${imgStyle};" />`
  }).join("")
  return `<p class="email-text email-emoticons" style="margin:0 0 ${SPACE[2]} 0;font-family:${FONT_CSS};font-size:${EMOTICON_SIZE_PX}px;font-weight:${TYPE.body.fontWeight};line-height:${TYPE.body.lineHeight};color:${C.mutedForeground};text-transform:none;">${imgs}</p>`
}

function buildCapabilitiesHtml(items: string[]): string {
  const style = TEXT_STYLE
  const lines = items.map((item) => `+ ${renderCopyHtml(item)}`).join("<br />")
  return `<p class="email-text" style="${style};">${lines}</p>`
}

function paperStyle(appUrl: string): string {
  const grain = escapeHtml(grainSrc(appUrl))
  return [
    `background-color:${C.background}`,
    `background-image:url('${grain}')`,
    "background-repeat:repeat",
    `background-size:${GRAIN.size} ${GRAIN.size}`,
  ].join(";")
}

function buildHtml(copy: WelcomeEmailCopy, appUrl: string, ctaUrl: string, locale: Locale): string {
  const title = escapeHtml(copy.subject)
  const header = buildHeaderHtml()
  const capabilities = buildCapabilitiesHtml(copy.capabilities)
  const paper = paperStyle(appUrl)

  return `<!DOCTYPE html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light" />
    <title>${title}</title>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&amp;display=swap" rel="stylesheet" />
    <style>
      :root {
        color-scheme: light only;
        supported-color-schemes: light;
      }
      body,
      .email-text,
      .email-text p,
      td.email-text {
        color: ${C.mutedForeground} !important;
      }
      .email-brand,
      .email-emoticons,
      .email-figure {
        text-transform: none !important;
      }
      .email-link {
        color: ${C.mutedForeground} !important;
        text-decoration: underline !important;
      }
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap');
    </style>
  </head>
  <body style="margin:0;padding:0;${paper};color:${C.mutedForeground};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.background}" style="${paper};">
      <tr>
        <td align="left" bgcolor="${C.background}" style="padding:${SPACE[5]} ${SPACE.gutter};${paper};">
          <table role="presentation" width="440" cellpadding="0" cellspacing="0" border="0" align="left" bgcolor="${C.background}" style="width:440px;max-width:100%;${paper};">
            <tr>
              <td align="left" class="email-text" bgcolor="${C.background}" style="font-family:${FONT_CSS};font-size:${TYPE.body.fontSize};font-weight:${TYPE.body.fontWeight};letter-spacing:${TYPE.body.letterSpacing};line-height:${TYPE.body.lineHeight};color:${C.mutedForeground};text-transform:lowercase;text-align:left;${paper};">
                ${header}
                ${buildTextParagraphHtml(copy.greeting)}
                ${buildTextParagraphHtml(copy.intro)}
                ${buildIntroEmoticonsHtml(appUrl)}
                ${buildTextParagraphHtml(copy.capabilitiesLead)}
                ${capabilities}
                ${buildTextParagraphHtml(copy.closingLine, `0 0 ${SPACE[3]} 0`)}
                <p style="margin:0 0 ${SPACE[4]} 0;">
                  <a href="${ctaUrl}" target="_blank" style="display:inline-block;background-color:${C.primaryAccessible};color:${C.primaryForeground};font-family:${FONT_CSS};font-size:${TYPE.small.fontSize};font-weight:${TYPE.small.fontWeight};letter-spacing:${TYPE.small.letterSpacing};line-height:${TYPE.small.lineHeight};text-transform:lowercase;text-decoration:none;padding:${SPACE.insetButton};border-radius:${RADIUS.md};">
                    ${escapeHtml(copy.cta)}
                  </a>
                </p>
                ${buildFigureHtml()}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

/**
 * Builds the welcome email for the given user locale.
 * Subject follows the locale, e.g. `bem-vindx ao SkyDIIV ヾ( ˃ᴗ˂ )◞`.
 */
export function renderWelcomeEmail(input: WelcomeEmailInput): WelcomeEmailContent {
  const appUrl = input.appUrl.replace(/\/+$/, "")
  const ctaUrl = `${appUrl}/home`
  const copy = getWelcomeEmailCopy(input.locale, input.firstName)

  return {
    subject: copy.subject,
    html: buildHtml(copy, appUrl, ctaUrl, input.locale),
    text: buildPlainText(copy, ctaUrl),
  }
}
