// SSE reader for the concierge — POST + ReadableStream, frame-parsed.
// Adapted from client/src/hooks/useAskStream.js (drops owner/confirm logic).
import { useCallback, useEffect, useRef, useState } from 'react'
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
  // 'idle' | 'sending' | 'streaming' | 'stopped' | 'error'
  const [status, setStatus] = useState('idle')
  const abortRef = useRef(null)
  // rAF token batching: accumulate token text and flush once per frame so React
  // renders at most once per animation frame instead of once per network chunk.
  const tokenBufRef = useRef('')
  const rafRef = useRef(0)           // pending rAF id (0 = none scheduled)
  const tokenHandlerRef = useRef(null)

  // Flush the accumulated token text to the handler in one call, then reset.
  const flushTokens = useCallback(() => {
    rafRef.current = 0
    const text = tokenBufRef.current
    if (!text) return
    tokenBufRef.current = ''
    tokenHandlerRef.current?.({ text })
  }, [])

  const cancelRaf = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }, [])

  const send = useCallback(async ({ message, history, context }, handlers) => {
    // DPDP §6 — ai consent is required before sending free text to the LLM.
    // The concierge is inherently LLM-backed so it must be blocked entirely when
    // the user has declined (or not yet granted) ai consent.
    if (!aiConsentGranted()) {
      handlers.blocked?.()
      return
    }
    // Cancel any prior in-flight stream before starting a new one.
    abortRef.current?.abort()
    cancelRaf()
    tokenBufRef.current = ''
    tokenHandlerRef.current = handlers.token || null
    setStreaming(true)
    setStatus('sending')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    let reader = null
    try {
      const res = await fetch(`${BASE}/finder/concierge`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-finder-device-id': finderStorage.getDeviceId() || '' },
        body: JSON.stringify({ message, history, context, sessionId: finderStorage.getSessionId() }),
      })
      // A non-2xx (429 rate-limit, 422 validation, 502 proxy) returns a JSON body,
      // not an SSE stream — surface it instead of silently parsing it as frames.
      if (!res.ok) {
        const msg = res.status === 429 ? 'Too many messages — give it a sec.' : 'Could not reach the concierge — try again?'
        handlers.error?.({ message: msg })
        setStatus('error')
        return
      }
      // Old iOS Safari (< 14.5) has no fetch ReadableStream (res.body is null / no
      // getReader) → without this the ENTIRE concierge reply (chips, card, text)
      // silently failed on those devices. Fall back to reading the FULL response
      // and parsing all SSE frames at once — no live typing, but everything lands.
      if (!res.body || typeof res.body.getReader !== 'function') {
        const text = await res.text()
        const { events } = parseSse(text.endsWith('\n\n') ? text : text + '\n\n')
        for (const ev of events) {
          if (ev.event === 'token' && typeof ev.data?.text === 'string') {
            tokenBufRef.current += ev.data.text
          } else {
            flushTokens()
            handlers[ev.event]?.(ev.data)
          }
        }
        flushTokens()
        setStatus('idle')
        return
      }
      reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const { events, rest } = parseSse(buf)
        buf = rest
        for (const ev of events) {
          // First token/card means real content is flowing → 'streaming'.
          if (ev.event === 'token' || ev.event === 'card') setStatus('streaming')
          if (ev.event === 'token') {
            // Batch token text; flush once per animation frame (not per chunk).
            const text = ev.data?.text
            if (typeof text === 'string') tokenBufRef.current += text
            if (!rafRef.current) rafRef.current = requestAnimationFrame(flushTokens)
          } else {
            // card / chips / status / error / done dispatch immediately. Flush any
            // buffered token first so ordering is preserved relative to the frame.
            flushTokens()
            cancelRaf()
            handlers[ev.event]?.(ev.data)
          }
        }
      }
      // Stream ended normally — flush any remaining buffered token text.
      flushTokens()
      cancelRaf()
      setStatus('idle')
    } catch (e) {
      // A stop() is not an error — swallow AbortError, mark 'stopped'.
      if (e.name === 'AbortError') {
        setStatus('stopped')
      } else {
        handlers.error?.({ message: e.message })
        setStatus('error')
      }
    } finally {
      cancelRaf()
      // Release the reader so the underlying stream can be collected.
      if (reader) {
        try { reader.cancel() } catch { /* already released */ }
        try { reader.releaseLock() } catch { /* already released */ }
      }
      setStreaming(false)
    }
  }, [cancelRaf, flushTokens])

  const stop = useCallback(() => {
    abortRef.current?.abort()
    cancelRaf()
  }, [cancelRaf])

  // Abort any in-flight stream + cancel a pending frame on unmount.
  useEffect(() => () => {
    abortRef.current?.abort()
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
  }, [])

  // `abort` kept as a deprecated alias of `stop` so existing callers/mocks that
  // destructure it don't break. TODO(chat-flow-polish): drop after callers move to stop().
  return { send, stop, abort: stop, streaming, status }
}
