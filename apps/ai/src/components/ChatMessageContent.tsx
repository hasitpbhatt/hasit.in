import { useState } from 'react'
import { parseMessageBlocks } from '../lib/chat-format'

function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(code)
          .then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
          .catch(() => setCopied(false))
      }}
      className="flex min-h-[44px] min-w-[44px] items-center justify-center px-2 text-2xs text-accent hover:underline"
      aria-label={copied ? 'Code copied' : 'Copy code'}
    >
      {copied ? 'Copied' : 'Copy code'}
    </button>
  )
}

/** Renders assistant text safely, with fenced code blocks kept readable and copyable. */
export default function ChatMessageContent({ text }: { text: string }) {
  const blocks = parseMessageBlocks(text)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {blocks.map((block, index) => {
        if (block.type === 'code') {
          return (
            <div key={index} className="min-w-0 overflow-hidden rounded-lg border border-line bg-bg">
              <div className="flex min-h-[44px] items-center justify-between border-b border-line px-3 text-2xs text-muted">
                <span>{block.language || 'code'}</span>
                <CopyCodeButton code={block.code} />
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-content">
                <code>{block.code}</code>
              </pre>
            </div>
          )
        }
        return (
          <p key={index} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {block.text}
          </p>
        )
      })}
    </div>
  )
}
