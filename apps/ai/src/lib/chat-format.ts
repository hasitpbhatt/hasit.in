export type MessageBlock =
  | { type: 'text'; text: string }
  | { type: 'code'; language: string; code: string }

/** Splits a plain-text assistant reply into text and fenced code blocks. */
export function parseMessageBlocks(text: string): MessageBlock[] {
  const blocks: MessageBlock[] = []
  const textLines: string[] = []
  let inCode = false
  let language = ''
  let codeLines: string[] = []

  const flushText = () => {
    if (textLines.length === 0) return
    const value = textLines.join('\n')
    textLines.length = 0
    if (value.trim()) blocks.push({ type: 'text', text: value })
  }

  const flushCode = () => {
    blocks.push({ type: 'code', language, code: codeLines.join('\n') })
    codeLines = []
    language = ''
    inCode = false
  }

  for (const line of text.split('\n')) {
    if (!inCode && line.startsWith('```')) {
      flushText()
      inCode = true
      language = line.slice(3).trim()
      continue
    }
    if (inCode && line.startsWith('```') && line.slice(3).trim() === '') {
      flushCode()
      continue
    }
    if (inCode) codeLines.push(line)
    else textLines.push(line)
  }

  if (inCode) flushCode()
  else flushText()

  return blocks
}
