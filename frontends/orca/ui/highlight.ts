// Colors code by its words, one line at a time: a comment or string that spans lines is colored on
// its first line only. The classes are the syntax colors of frontends/orca/ui/page.css.
import { esc } from './view'

const KEYWORDS = new Set(
  'abstract and array as assert async await break case catch class clone const continue declare def default defer del do echo elif else elseif empty end enum export extends false final finally fn for foreach from func function global go if impl implements import in include instanceof interface is isset lambda let list match mod mut namespace new nil none not null of or package parent pass private protected pub public raise readonly require require_once return self static struct switch throw throws trait true try type undefined unset use var void while with yield'.split(
    ' ',
  ),
)

type Comments = 'hash' | 'slash' | 'dash' | 'both' | 'block'
const COMMENTS: Record<string, Comments> = {
  py: 'hash',
  rb: 'hash',
  sh: 'hash',
  bash: 'hash',
  zsh: 'hash',
  yml: 'hash',
  yaml: 'hash',
  toml: 'hash',
  ini: 'hash',
  conf: 'hash',
  tf: 'hash',
  r: 'hash',
  dockerfile: 'hash',
  makefile: 'hash',
  sql: 'dash',
  lua: 'dash',
  hs: 'dash',
  css: 'block',
  html: 'block',
  xml: 'block',
  svg: 'block',
  js: 'slash',
  mjs: 'slash',
  cjs: 'slash',
  jsx: 'slash',
  ts: 'slash',
  mts: 'slash',
  tsx: 'slash',
  go: 'slash',
  rs: 'slash',
  java: 'slash',
  kt: 'slash',
  swift: 'slash',
  c: 'slash',
  h: 'slash',
  cpp: 'slash',
  hpp: 'slash',
  cs: 'slash',
  scss: 'slash',
  less: 'slash',
  dart: 'slash',
}
const BLOCK = String.raw`\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$)|^\s*\*(?=[\s/]|$).*$`
const COMMENT: Record<Comments, string> = {
  hash: String.raw`(?<![^\s;])#.*$`,
  slash: String.raw`\/\/.*$|${BLOCK}`,
  dash: String.raw`--.*$|\/\*.*?(?:\*\/|$)`,
  block: BLOCK,
  both: String.raw`\/\/.*$|(?<![^\s;])#(?!\[).*$|${BLOCK}`,
}
const REST = String.raw`('(?:\\.|[^'\\])*'?|"(?:\\.|[^"\\])*"?|${'`'}(?:\\.|[^${'`'}\\])*${'`'}?)|(\$\w+)|(\b\d[\w.]*)|([A-Za-z_]\w*)(?=(\s*\()?)`
const CODE = Object.fromEntries(
  Object.entries(COMMENT).map(([k, v]) => [k, new RegExp(`(${v})|${REST}`, 'g')]),
) as Record<Comments, RegExp>
const JSON_TOKEN = /("(?:\\.|[^"\\])*"?)(\s*:)?|(-?\b\d[\d.eE+-]*|\b(?:true|false|null)\b)/g
const PLAIN = new Set(['md', 'markdown', 'txt', 'rst', 'csv', 'tsv', 'log'])

/** What the file is written in: its extension, or its name when it has none. */
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return name.slice(name.lastIndexOf('.') + 1)
}

/** Characters that would break the row, reorder the text around them or show as nothing. */
const HIDDEN = new RegExp(
  String.raw`[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]`,
  'g',
)
const shown = (text: string): string =>
  esc(text).replace(HIDDEN, (c) => {
    const code = c.charCodeAt(0)
    const name =
      code === 13
        ? 'CR'
        : code === 27
          ? 'ESC'
          : `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
    return `<span class="ctl">${name}</span>`
  })
const span = (cls: string, text: string) =>
  cls ? `<span class="${cls}">${shown(text)}</span>` : shown(text)

/** One line of code as markup. */
export function highlight(text: string, language: string): string {
  if (PLAIN.has(language)) return shown(text)
  const json = language === 'json' || language === 'jsonc'
  const pattern = json ? JSON_TOKEN : CODE[COMMENTS[language] ?? 'both']
  let out = ''
  let last = 0
  for (const m of text.matchAll(pattern)) {
    out += shown(text.slice(last, m.index))
    last = m.index + m[0].length
    if (json)
      out += m[1] ? span(m[2] ? 'tk-v' : 'tk-s', m[1]) + shown(m[2] ?? '') : span('tk-n', m[0])
    else if (m[1]) out += span('tk-c', m[0])
    else if (m[2]) out += span('tk-s', m[0])
    else if (m[3]) out += span('tk-v', m[0])
    else if (m[4]) out += span('tk-n', m[0])
    else {
      const word = m[5]
      const keyword = KEYWORDS.has(word) || /^(None|True|False|NULL|SELECT|FROM|WHERE)$/.test(word)
      out += span(keyword ? 'tk-k' : m[6] ? 'tk-f' : /^[A-Z]/.test(word) ? 'tk-t' : '', word)
    }
  }
  return out + shown(text.slice(last))
}
