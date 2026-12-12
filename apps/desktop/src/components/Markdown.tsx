import type { ReactNode } from 'react'

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph' | 'code'; text: string }
  | { kind: 'ul' | 'ol'; items: { text: string; depth: number; value?: number }[] }

const digits = (text: string) => Number(text.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)))

/** The subset that summaries use. Anything else, including links, images and HTML, stays visible as plain text. */
export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = []
  let open = false
  let fence: string[] | undefined
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) {
      if (fence) { blocks.push({ kind: 'code', text: fence.join('\n') }); fence = undefined } else fence = []
      open = false
      continue
    }
    if (fence) { fence.push(line); continue }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    const item = /^(\s*)(?:[-*+•]|([0-9۰-۹]{1,9})[.)])\s+(.*)$/.exec(line)
    const last = blocks.at(-1)
    if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) open = false
    else if (heading) { blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2].replace(/\s#+$/, '') }); open = false }
    else if (item) {
      const kind = item[2] ? 'ol' : 'ul'
      const entry = { text: item[3].replace(/^\[([ xX])\]\s/, (_, mark: string) => mark === ' ' ? '☐ ' : '☑ '), depth: Math.min(4, Math.floor(item[1].replace(/\t/g, '    ').length / 2)), value: item[2] ? digits(item[2]) : undefined }
      if (last?.kind === kind) last.items.push(entry)
      else blocks.push({ kind, items: [entry] })
      open = false
    } else if (open && last?.kind === 'paragraph') last.text += '\n' + line.trim()
    else { blocks.push({ kind: 'paragraph', text: line.trim() }); open = true }
  }
  if (fence) blocks.push({ kind: 'code', text: fence.join('\n') })
  return blocks
}

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\s][^*\n]*\*)/).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`')) return <code key={index} dir="auto">{part.slice(1, -1)}</code>
    return <em key={index}>{part.slice(1, -1)}</em>
  })
}

export function Markdown({ source, dir }: { source: string; dir: 'rtl' | 'ltr' }) {
  return <div className="markdown" dir={dir} lang={dir === 'rtl' ? 'fa' : 'en'}>{parseMarkdown(source).map((block, index) => {
    if ('items' in block) {
      const List = block.kind
      return <List key={index}>{block.items.map((item, i) => <li key={i} value={item.value} style={item.depth ? { marginInlineStart: `${item.depth * 1.2}em` } : undefined}>{inline(item.text)}</li>)}</List>
    }
    if (block.kind === 'heading') { const Heading = block.level <= 2 ? 'h3' : 'h4'; return <Heading key={index}>{inline(block.text)}</Heading> }
    if (block.kind === 'code') return <pre key={index} dir="ltr">{block.text}</pre>
    return <p key={index}>{inline(block.text)}</p>
  })}</div>
}
