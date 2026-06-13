// ChatPanel — the group's live chat. Renders the message list (initial load from
// group.messages + live socket group:message appended by the parent), auto-scrolls
// to the newest line, and a text input that calls onSend(text). Input is capped at
// 500 chars to mirror the brain's MSG text cap.
//
// Message shape: { deviceId, username, text, ts? }.
import { useEffect, useRef, useState } from 'react'
import { Hand } from 'lucide-react'

const MAX_LEN = 500

export function ChatPanel({ messages = [], myDeviceId, onSend }) {
  const [text, setText] = useState('')
  const endRef = useRef(null)

  // Auto-scroll to newest whenever the list grows. Guarded because jsdom (tests)
  // and some older browsers don't implement scrollIntoView.
  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ block: 'end' })
    }
  }, [messages.length])

  function submit(e) {
    e?.preventDefault()
    const t = text.trim()
    if (!t) return
    onSend(t.slice(0, MAX_LEN))
    setText('')
  }

  return (
    <div className="flex flex-col">
      <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-3">
        chat
      </p>

      <div className="surface px-4 py-3 max-h-64 overflow-y-auto flex flex-col gap-2.5">
        {messages.length === 0 ? (
          <p className="text-caption text-cream-dim italic py-4 text-center flex items-center justify-center gap-1.5">
            <Hand size={14} aria-hidden /> say hi — break the ice
          </p>
        ) : (
          messages.map((m, i) => {
            const isMe = m.deviceId === myDeviceId
            return (
              <div key={m.ts ? `${m.ts}-${i}` : i} className={isMe ? 'self-end text-right max-w-[85%]' : 'self-start max-w-[85%]'}>
                <p className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim mb-0.5">
                  {isMe ? 'you' : m.username}
                </p>
                <p
                  className={[
                    'inline-block rounded-2xl px-3 py-1.5 text-body leading-snug',
                    isMe ? 'bg-cream text-canvas' : 'bg-canvas-700 text-cream',
                  ].join(' ')}
                >
                  {m.text}
                </p>
              </div>
            )
          })
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="mt-3 flex gap-2">
        <input
          type="text"
          value={text}
          maxLength={MAX_LEN}
          onChange={(e) => setText(e.target.value)}
          placeholder="message the group…"
          className="flex-1 rounded-card bg-canvas-700 text-cream placeholder:text-cream-dim px-4 py-3 border border-acid/30 focus:border-acid focus:outline-none"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="btn-pill bg-cream text-canvas hover:bg-cream-200 disabled:bg-canvas-600 disabled:text-cream-dim px-5"
        >
          send
        </button>
      </form>
    </div>
  )
}
