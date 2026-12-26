/**
 * Email-safe subset of SkyDIIV design tokens.
 * Keep in sync with SkyDIIV--sketches/design/ui/src/tokens.ts
 */
export const C = {
  background: "#F4F4F2",
  card: "#ECEAE4",
  foreground: "#828A92",
  mutedForeground: "#9E988C",
  border: "#C2BCA8",
  primary: "#6C92AB",
  primaryAccessible: "#50748C",
  primaryForeground: "#F4F4F2",
} as const

export const TYPE = {
  fontFamily: "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif",
  /** Landing feature description: `text-sm font-medium leading-relaxed text-muted-foreground`. */
  body: {
    fontSize: "14px",
    fontWeight: "500",
    letterSpacing: "0",
    lineHeight: "1.625",
  },
  small: {
    fontSize: "13px",
    fontWeight: "500",
    letterSpacing: "0.04em",
    lineHeight: "1.6",
  },
} as const

/** Page grain tile (design-system fractalNoise at page opacity 0.04, composited on paper). */
export const GRAIN = {
  publicPath: "/changelog/grain-page.png",
  size: "90px",
} as const

export function grainSrc(appUrl: string): string {
  return `${appUrl.replace(/\/+$/, "")}${GRAIN.publicPath}`
}

export const SPACE = {
  1: "8px",
  2: "16px",
  3: "24px",
  4: "40px",
  5: "64px",
  insetButton: "10px 20px",
  gutter: "24px",
} as const

export const RADIUS = {
  md: "4px",
} as const
