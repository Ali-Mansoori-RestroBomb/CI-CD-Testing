// SSE reader for the concierge — POST + ReadableStream, frame-parsed.
// Adapted from client/src/hooks/useAskStream.js (drops owner/confirm logic).
import { useCallback, useRef, useState } from 'react'
import { finderStorage } from '../storage/finderStorage'
import { aiConsentGranted } from '../lib/consent'

const BASE = import.meta.env.VITE_FINDER_API || ''

export function parseSse(buf) {
  const events = []
  // sse-starlette frames with CRLF (`event: x\r\ndata: y\r\n\r\n`). Normalise to
  // \n so frame-splitting on \n\n works — without this, no events ever parse in
  // the browser. The full accumulated buffer is reprocessed each call, so a CRLF
  // split across two network chunks still resolves correctly.
  let rest = buf.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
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
    // DPDP §6 — ai consent is required before sending free text to the LLM.
    // The concierge is inherently LLM-backed so it must be blocked entirely when
    // the user has declined (or not yet granted) ai consent.
    if (!aiConsentGranted()) {
      handlers.blocked?.()
      return
    }
    setStreaming(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await fetch(`${BASE}/finder/concierge`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-finder-device-id': finderStorage.getDeviceId() || '' },
        body: JSON.stringify({ message, history, context, sessionId: finderStorage.getSessionId() }),
      })
      // A non-2xx (429 rate-limit, 422 validation, 502 proxy) returns a JSON body,
      // not an SSE stream — surface it instead of silently parsing it as frames.
      if (!res.ok || !res.body) {
        const msg = res.status === 429 ? 'Too many messages — give it a sec.' : 'Could not reach the concierge — try again?'
        handlers.error?.({ message: msg })
        return
      }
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
