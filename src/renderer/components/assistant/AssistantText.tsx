import React from 'react'
import { assetNumbers } from '../../../shared/contracts/assistant.contract'

const marked = new RegExp(`(\\*\\*[^*]+\\*\\*|${assetNumbers.source})`)

/** Shows an answer as paragraphs, lists and emphasis. Everything else in it stays plain text. */
export function AssistantText({ value, link }: { value: string; link(ref: string): React.ReactNode }) {
  const inline = (line: string) => line.split(marked).map((part, i) => {
    if (i % 2 === 0) return part
    const bold = part.startsWith('**')
    return <React.Fragment key={i}>{bold ? <strong>{inline(part.slice(2, -2))}</strong> : link(part) || part}</React.Fragment>
  })
  const blocks: { list: boolean; lines: string[] }[] = []
  for (const line of value.split('\n')) {
    const item = /^\s*(?:[-*•]|\d+[.、)])\s+/.exec(line), last = blocks.at(-1)
    if (!line.trim()) blocks.push({ list: false, lines: [] })
    else if (item && last?.list) last.lines.push(line.trim().replace(/^[-*•]\s+/, ''))
    else if (item) blocks.push({ list: true, lines: [line.trim().replace(/^[-*•]\s+/, '')] })
    else if (last && !last.list && last.lines.length) last.lines.push(line)
    else blocks.push({ list: false, lines: [line.replace(/^#+\s*/, '')] })
  }
  return <div className="assistant-text">{blocks.filter(block => block.lines.length).map((block, i) => block.list
    ? <ul key={i}>{block.lines.map((line, n) => <li key={n}>{inline(line)}</li>)}</ul>
    : <p key={i}>{inline(block.lines.join('\n'))}</p>)}</div>
}
