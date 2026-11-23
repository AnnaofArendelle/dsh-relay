/** Plain notification previews. Never read reasoning, tool output, or user answers. */
export const PREVIEW_LIMIT = 1200

export function notificationText(value, limit = PREVIEW_LIMIT) {
  if (typeof value !== 'string') return ''
  const text = value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{16,}=*/gi, 'Bearer [redacted]')
    .replace(/!\[[^\]]*\]\([^\n]*?\)/g, '')
    .replace(/\[([^\]]+)\]\((?:<[^>]*>|[^)\n]*)\)/g, '$1')
    .replace(/^\s*```[^\n]*$/gm, '')
    .replace(/^\s*~~~[^\n]*$/gm, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/(\*\*|__)([\s\S]+?)\1/g, '$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const chars = Array.from(text)
  return chars.length <= limit ? text : chars.slice(0, Math.max(0, limit - 1)).join('') + '…'
}

/** Read only the tail of the completed turn, once, from the committed log. */
export function resultPreview(session, turn) {
  if (!Number.isSafeInteger(turn) || typeof session.eventAt !== 'function') return ''
  const end = session.currentBatchPublication?.seq ?? session.seq - 1
  if (!Number.isSafeInteger(end)) return ''
  for (let seq = end; seq >= 0; seq--) {
    const event = session.eventAt(seq)
    if (!event) continue
    if (event.type === 'turn/start') return ''
    if (event.type !== 'assistant/message') continue
    if (event.data?.turn !== turn) return ''
    const blocks = event.data.message?.content
    if (event.data.interrupted || !Array.isArray(blocks) || blocks.some(block => block.type === 'tool-call')) return ''
    return notificationText(blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n'))
  }
  return ''
}

/** Prompt and option labels only; details and submitted answers stay private. */
export function questionPreview(questions) {
  if (!Array.isArray(questions)) return ''
  const items = questions.map(item => {
    if (!item || typeof item.question !== 'string') return ''
    const header = typeof item.header === 'string' && item.header.trim() ? `${item.header}: ` : ''
    const labels = Array.isArray(item.options)
      ? item.options.filter(option => typeof option?.label === 'string').map(option => option.label).join(' / ')
      : ''
    return `${header}${item.question}${labels ? '\n' + labels : ''}`
  }).filter(Boolean)
  return notificationText(items.join('\n\n'))
}
