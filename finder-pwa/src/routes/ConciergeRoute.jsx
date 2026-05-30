// /chat — AI Concierge. Streaming chat with inline cards + tappable chips.
import { useEffect, useRef, useState } from 'react'
import { useConciergeStream } from '../hooks/useConciergeStream'
import { ConciergeCard } from '../components/finder/ConciergeCard'
import { ChipRow } from '../components/finder/ChipRow'
import { useGeoCity } from '../hooks/useGeoCity'
import { track } from '../lib/track'

export default function ConciergeRoute() {
  const { send, streaming } = useConciergeStream()
  const geo = useGeoCity()
  const [input, setInput] = useState('')
  const [chips, setChips] = useState([])
  // msgs: {role:'user'|'assistant', content?, card?}
  const [msgs, setMsgs] = useState([{ role: 'assistant', content: "Hey — what are you in the mood for? I'll find you a spot." }])
  const endRef = useRef(null)
  // The card currently on screen, so the next turn can answer "is IT good for
  // kids?" — a ref because the card handler sets it mid-send and the following
  // send must read the latest value (state would be stale in the closure).
  const lastPickRef = useRef(null)

  useEffect(() => { track('concierge_opened', {}) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs])

  async function sendMessage(text) {
    const t = (text || '').trim()
    if (!t || streaming) return
    setChips([])                       // a new turn supersedes the old chips
    track('concierge_message', { query: t })
    // History = every non-card turn (cards aren't replayed to the LLM). Keep
    // empty-string assistant turns so an errored turn still appears in context.
    // Cap at the last 12 turns — the backend ConciergeRequest enforces max_length=12
    // (and only uses the last 6), so an uncapped history 422s on long conversations.
    const history = msgs.filter(m => !m.card).map(m => ({ role: m.role, content: m.content || '' })).slice(-12)
    setMsgs(m => [...m, { role: 'user', content: t }, { role: 'assistant', content: '' }])
    const ctx = {
      ...(geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : {}),
      ...(lastPickRef.current?.slug ? { lastPick: lastPickRef.current } : {}),
    }
    // Replace the last message immutably — never mutate the committed state object.
    const patchLast = (patch) => setMsgs(m => {
      const c = [...m]
      const last = c[c.length - 1]
      c[c.length - 1] = { ...last, ...patch(last) }
      return c
    })
    await send({ message: t, history, context: ctx }, {
      token: ({ text }) => patchLast((last) => ({ content: (last.content || '') + text })),
      // Insert the card BEFORE the trailing assistant text bubble so the bubble
      // stays last and keeps receiving token text (the reply references the card).
      card: (rec) => {
        lastPickRef.current = rec?.pick ? { slug: rec.pick.slug, name: rec.pick.name } : lastPickRef.current
        setMsgs(m => {
          const c = [...m]
          c.splice(Math.max(0, c.length - 1), 0, { role: 'assistant', card: rec })
          return c
        })
      },
      chips: ({ chips }) => setChips(Array.isArray(chips) ? chips : []),
      error: ({ message }) => patchLast(() => ({ content: message })),
    })
  }

  function submit(e) {
    e?.preventDefault()
    const text = input
    setInput('')
    sendMessage(text)
  }

  return (
    <section className="stage flex flex-col h-[100dvh]">
      <header className="px-5 pt-4 pb-2">
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}>✨ concierge</span>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-3 flex flex-col gap-2 max-w-xl mx-auto w-full">
        {msgs.map((m, i) => m.card
          ? <ConciergeCard key={i} rec={m.card} />
          : <div key={i} className={`max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug ${m.role === 'user' ? 'self-end bg-magenta text-canvas' : 'self-start bg-canvas-700 text-cream'}`}>
              {m.content || (streaming && i === msgs.length - 1 ? '…' : '')}
            </div>)}
        <div ref={endRef} />
      </div>
      <ChipRow chips={chips} onTap={sendMessage} disabled={streaming} />
      <form onSubmit={submit} className="px-5 py-3 flex gap-2 max-w-xl mx-auto w-full">
        <input value={input} onChange={e => setInput(e.target.value)} disabled={streaming}
          placeholder="cozy date night in bandra…" aria-label="Message the concierge"
          className="flex-1 rounded-full bg-canvas-700 text-cream px-4 py-3 outline-none placeholder:text-cream-dim" />
        <button type="submit" disabled={streaming || !input.trim()} aria-label="Send"
          className="btn-pill bg-cream text-canvas disabled:bg-canvas-600 disabled:text-cream-dim px-5">→</button>
      </form>
    </section>
  )
}
