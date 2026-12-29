// A strict structure check for the HTML report, without an HTML parser: the
// report writes a fixed set of tags and attributes, so anything else, an
// unclosed tag, or a raw `<` or `>` in text means that report text escaped.

const TAGS = new Set([
  'html',
  'head',
  'meta',
  'title',
  'style',
  'body',
  'main',
  'header',
  'footer',
  'section',
  'article',
  'details',
  'summary',
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'strong',
  'code',
  'pre',
  'ul',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
])
const VOID = new Set(['meta'])
const ATTRIBUTES = new Set([
  'lang',
  'charset',
  'http-equiv',
  'content',
  'name',
  'class',
  'id',
  'aria-labelledby',
  'scope',
  'title',
  'open',
])

/** Every problem of the document; an empty list for a valid report. */
export function htmlProblems(document: string): string[] {
  const problems: string[] = []
  if (!document.startsWith('<!doctype html>\n')) {
    problems.push('the document does not start with <!doctype html>')
  }
  const style = /<style>([\s\S]*?)<\/style>/.exec(document)
  const body = document.replace(/^<!doctype html>\n/, '').replace(style?.[1] ?? '\u0000', '')
  const stack: string[] = []
  const text = body.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-z-]+(?:="[^"<>]*")?)*)\s*>/g,
    (_, close: string, tag: string, attributes: string) => {
      if (!TAGS.has(tag)) {
        problems.push(`unexpected tag <${tag}>`)
      }
      for (const [, name] of attributes.matchAll(/([a-z-]+)(?:="[^"]*")?/g)) {
        if (!ATTRIBUTES.has(name ?? '')) {
          problems.push(`unexpected attribute ${String(name)} on <${tag}>`)
        }
      }
      if (close === '/') {
        const open = stack.pop()
        if (open !== tag) {
          problems.push(`</${tag}> closes <${String(open)}>`)
        }
      } else if (!VOID.has(tag)) {
        stack.push(tag)
      }
      return ''
    },
  )
  if (stack.length > 0) {
    problems.push(`unclosed: ${stack.join(', ')}`)
  }
  if (/[<>]/.test(text)) {
    problems.push('raw < or > in text')
  }
  return problems
}

/** The style sheet of the document, as the Content Security Policy hashes it. */
export function styleSheet(document: string): string {
  return /<style>([\s\S]*?)<\/style>/.exec(document)?.[1] ?? ''
}
