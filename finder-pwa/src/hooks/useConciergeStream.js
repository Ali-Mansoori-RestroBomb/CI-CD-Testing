// SSE reader for the concierge — POST + ReadableStream, frame-parsed.
// Adapted from client/src/hooks/useAskStream.js (drops owner/confirm logic).
import { useCallback, useRef, useState } from 'react'
import { finderStorage } from '../storage/finderStorage'

const BASE = import.meta.env.VITE_FINDER_API || ''

export function parseSse(buf) {
  const events = []
  let rest = buf
  let idx
  while ((idx = rest.indexOf('\n\n')) !== -1) {
    const block = rest.slice(0, idx)
    rest = rest.slice(idx + 2)
    let event = 'message'
    let dataLine = ''
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLine += line.slice(5).trim()
    }
    if (!dataLine) continue
    try { events.push({ event, data: JSON.parse(dataLine) }) } catch { /* skip */ }
  }
  return { events, rest }
}

export function useConciergeStream() {
  const [streaming, setStreaming] = useState(false)
  const abortRef = useRef(null)

  const send = useCallback(async ({ message, history, context }, handlers) => {
    setStreaming(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await fetch(`${BASE}/finder/concierge`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-finder-device-id': finderStorage.getDeviceId() || '' },
        body: JSON.stringify({ message, history, context, sessionId: finderStorage.getSessionId() }),
      })
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const { events, rest } = parseSse(buf)
        buf = rest
        for (const ev of events) handlers[ev.event]?.(ev.data)
      }
    } catch (e) {
      if (e.name !== 'AbortError') handlers.error?.({ message: e.message })
    } finally {
      setStreaming(false)
    }
  }, [])

  const abort = useCallback(() => abortRef.current?.abort(), [])
  return { send, abort, streaming }
}
