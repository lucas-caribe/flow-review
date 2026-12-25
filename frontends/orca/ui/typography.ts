// The diff's font follows Orca's file editor (host API 1.6). An older Orca leaves the stylesheet's:
// Geist Mono.

export type Typography = {
  cssFontFamily: string
  fontSize: number
  fontWeight: string
  lineHeight: number
  fontLigatures: boolean
}
/** The CSS variables of frontends/orca/ui/page.css the diff's text takes, and the height of a row in px. */
export type CodeStyle = { vars: Record<string, string>; rowHeight: number }

/** The height of a row in the stylesheet's own font. */
export const ROW_HEIGHT = 20

/** `mac`: whether this is macOS, whose editor gives an automatic line height more room. */
export function codeStyle(t: Typography, mac = false): CodeStyle | null {
  if (!(t.fontSize > 0) || !Number.isFinite(t.fontSize)) return null
  // Like the editor: 0 is automatic, below 8 a multiple of the size, and anything else px.
  const asked = Number.isFinite(t.lineHeight) && t.lineHeight > 0 ? t.lineHeight : mac ? 1.5 : 1.35
  const rowHeight = Math.max(Math.round(asked < 8 ? asked * t.fontSize : asked), 8)
  return {
    rowHeight,
    vars: {
      '--code-font': t.cssFontFamily || 'var(--mono)',
      '--code-size': `${t.fontSize}px`,
      '--code-weight': /^(normal|bold|[1-9]\d{0,2}|1000)$/.test(t.fontWeight)
        ? t.fontWeight
        : 'normal',
      '--code-line': `${rowHeight}px`,
      '--code-ligatures': t.fontLigatures ? 'normal' : 'none',
      '--code-features': t.fontLigatures ? 'normal' : '"liga" 0, "calt" 0',
    },
  }
}

type Host = {
  host: { has(method: string): boolean; call(method: 'editor.readTypography'): Promise<Typography> }
  on(event: 'editor.typography.changed', handler: (t: Typography) => void): unknown
}

/** Hands `apply` the editor's font now and after each change. */
export async function followTypography(
  orca: Host,
  apply: (style: CodeStyle) => void,
  mac = false,
): Promise<void> {
  if (!orca.host.has('editor.readTypography')) return
  let changed = false
  const take = (t: Typography) => {
    const style = codeStyle(t, mac)
    if (style) apply(style)
  }
  try {
    orca.on('editor.typography.changed', (t) => {
      changed = true
      take(t)
    })
  } catch {}
  try {
    const now = await orca.host.call('editor.readTypography')
    // A change that arrived while the first read was on its way is newer.
    if (!changed) take(now)
  } catch {}
}
