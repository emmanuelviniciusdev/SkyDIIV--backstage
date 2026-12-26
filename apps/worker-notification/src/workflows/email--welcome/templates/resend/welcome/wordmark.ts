/**
 * Product wordmark — keep in sync with SkyDIIV--sketches/design/ui/src/tokens.ts (`logo`).
 */
export const LOGO_HASH = {
  ch: "#" as const,
  top: "#C8CCD2",
  bottom: "#E2E5E9",
}

export const LOGO_LETTER_GRADIENTS = [
  { ch: "S", top: "#AC7C76", bottom: "#C69689" },
  { ch: "k", top: "#CAA07F", bottom: "#E4BC96" },
  { ch: "y", top: "#B1B1A4", bottom: "#D0C3A9" },
  { ch: "D", top: "#7496AD", bottom: "#9DB0BF" },
  { ch: "I", top: "#85A5BF", bottom: "#AAB7C8" },
  { ch: "I", top: "#B4BFD5", bottom: "#C5C0CD" },
  { ch: "V", top: "#A39BBF", bottom: "#BDADC4" },
] as const

function letterHtml(ch: string, top: string, bottom: string, extraStyle = ""): string {
  const style = [
    "display:inline-block",
    `color:${top}`,
    `background:linear-gradient(180deg,${top} 0%,${bottom} 100%)`,
    "background-size:100% 130%",
    "background-repeat:no-repeat",
    "background-position:center top",
    "-webkit-background-clip:text",
    "background-clip:text",
    "-webkit-text-fill-color:transparent",
    extraStyle,
  ]
    .filter(Boolean)
    .join(";")
  return `<span style="${style};">${ch}</span>`
}

export function buildWordmarkHtml(fontFamily: string): string {
  const hash = letterHtml(LOGO_HASH.ch, LOGO_HASH.top, LOGO_HASH.bottom, "font-size:0.65em;font-weight:500;vertical-align:baseline")
  const letters = LOGO_LETTER_GRADIENTS.map(({ ch, top, bottom }) => letterHtml(ch, top, bottom)).join("")

  return `<span role="img" aria-label="SkyDIIV" style="display:inline-block;font-family:${fontFamily};font-size:32px;font-weight:500;letter-spacing:0.3em;text-transform:none;line-height:1.2;white-space:nowrap;">${hash}${letters}</span>`
}
