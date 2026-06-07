import { renderHook, act } from '@testing-library/react'
import { vi, beforeEach, afterEach, describe, it, expect } from 'vitest'
import { setConsent } from '../lib/consent'
import { parseSse, useConciergeStream } from './useConciergeStream'

describe('parseSse', () => {
  it('parses event/data frames', () => {
    const buf = 'event: status\ndata: {"state":"thinking"}\n\nevent: token\ndata: {"text":"hi"}\n\n'
    const { events, rest } = parseSse(buf)
    expect(events).toEqual([
      { event: 'status', data: { state: 'thinking' } },
      { event: 'token', data: { text: 'hi' } },
    ])
    expect(rest).toBe('')
  })
  it('keeps an incomplete trailing frame in rest', () => {
    const { events, rest } = parseSse('event: token\ndata: {"text":"hi"}\n\nevent: done\ndata: {}')
    expect(events.length).toBe(1)
    expect(rest).toContain('done')
  })
  it('parses CRLF (\\r\\n) framing that sse-starlette emits', () => {
    // The real server frames with \r\n\r\n — parseSse must normalise it.
    const buf = 'event: card\r\ndata: {"pick":{"slug":"x"}}\r\n\r\nevent: token\r\ndata: {"text":"hi"}\r\n\r\n'
    const { events, rest } = parseSse(buf)
    expect(events).toEqual([
      { event: 'card', data: { pick: { slug: 'x' } } },
      { event: 'token', data: { text: 'hi' } },
    ])
    expect(rest).toBe('')
  })
})

// ── Stop / abort + rAF token batching + status state machine ─────────────────

const enc = new TextEncoder()
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

/**
 * Build a fake `fetch` whose body is a manually-driven ReadableStream reader.
 * Returns { fetchImpl, push(text), close(), pushed } so a test can interleave
 * chunk delivery with stop()/rAF flushing.
 */
function makeStreamFetch() {
  let resolveNext = null
  const queue = []
  let closed = false
  const drain = () => {
    if (resolveNext && (queue.length || closed)) {
      const r = resolveNext
      resolveNext = null
      if (queue.length) r({ done: false, value: enc.encode(queue.shift()) })
      else r({ done: true })
    }
  }
  const reader = {
    read: () => new Promise((res) => { resolveNext = res; drain() }),
    cancel: vi.fn(() => Promise.resolve()),
    releaseLock: vi.fn(),
  }
  const fetchImpl = vi.fn((_url, opts) => {
    // remember the signal so the test can assert it was passed + reacts to abort
    fetchImpl.signal = opts?.signal
    return Promise.resolve({ ok: true, body: { getReader: () => reader } })
  })
  return {
    fetchImpl,
    reader,
    push: (text) => { queue.push(text); drain() },
    close: () => { closed = true; drain() },
  }
}

// rAF control: drive frames manually so batching is deterministic in jsdom.
function installRaf() {
  const cbs = []
  globalThis.requestAnimationFrame = vi.fn((cb) => { cbs.push(cb); return cbs.length })
  globalThis.cancelAnimationFrame = vi.fn((id) => { cbs[id - 1] = null })
  return {
    flush: () => {
      const pending = cbs.splice(0).filter(Boolean)
      for (const cb of pending) cb(performance.now())
    },
    pendingCount: () => cbs.filter(Boolean).length,
  }
}

describe('useConciergeStream — stop / batching / status', () => {
  let raf
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('finder_device_id', 'test-device')
    setConsent({ ai: true, location: false, analytics: false })
    raf = installRaf()
  })
  afterEach(() => vi.restoreAllMocks())

  it('passes an AbortSignal to fetch and exposes stop()', async () => {
    const s = makeStreamFetch()
    global.fetch = s.fetchImpl
    const { result } = renderHook(() => useConciergeStream())
    expect(typeof result.current.stop).toBe('function')

    let p
    await act(async () => {
      p = result.current.send({ message: 'pizza', history: [], context: {} }, {})
      await Promise.resolve()
    })
    expect(s.fetchImpl).toHaveBeenCalled()
    expect(s.fetchImpl.signal).toBeInstanceOf(AbortSignal)
    await act(async () => { result.current.stop(); s.close(); await p })
  })

  it('stop() aborts: AbortError does NOT call the error handler and status becomes "stopped"', async () => {
    // fetch that rejects with an AbortError when the signal fires.
    let abortReject = null
    const fetchImpl = vi.fn((_url, opts) => new Promise((_res, rej) => {
      abortReject = () => {
        const e = new Error('aborted')
        e.name = 'AbortError'
        rej(e)
      }
      opts.signal.addEventListener('abort', abortReject)
    }))
    global.fetch = fetchImpl
    const handlers = { error: vi.fn(), token: vi.fn() }
    const { result } = renderHook(() => useConciergeStream())

    let p
    await act(async () => {
      p = result.current.send({ message: 'pizza', history: [], context: {} }, handlers)
      await Promise.resolve()
    })
    expect(result.current.status).toBe('sending')

    await act(async () => { result.current.stop(); await p })

    expect(handlers.error).not.toHaveBeenCalled()
    expect(result.current.status).toBe('stopped')
    expect(result.current.streaming).toBe(false)
  })

  it('batches token text across one rAF: many chunks → one handler call with the concatenated text', async () => {
    const s = makeStreamFetch()
    global.fetch = s.fetchImpl
    const token = vi.fn()
    const { result } = renderHook(() => useConciergeStream())

    let p
    await act(async () => {
      p = result.current.send({ message: 'pizza', history: [], context: {} }, { token })
      await Promise.resolve()
      // three token chunks delivered before any frame flushes
      s.push(frame('token', { text: 'a' }))
      await Promise.resolve()
      s.push(frame('token', { text: 'b' }))
      await Promise.resolve()
      s.push(frame('token', { text: 'c' }))
      await Promise.resolve()
    })

    // Nothing dispatched yet — the buffer is waiting on an animation frame.
    expect(token).not.toHaveBeenCalled()

    await act(async () => { raf.flush() })
    // One batched call with all three chunks concatenated.
    expect(token).toHaveBeenCalledTimes(1)
    expect(token).toHaveBeenCalledWith({ text: 'abc' })

    await act(async () => { s.close(); await p })
  })

  it('flushes any buffered token on stream end (done)', async () => {
    const s = makeStreamFetch()
    global.fetch = s.fetchImpl
    const token = vi.fn()
    const done = vi.fn()
    const { result } = renderHook(() => useConciergeStream())

    let p
    await act(async () => {
      p = result.current.send({ message: 'x', history: [], context: {} }, { token, done })
      await Promise.resolve()
      s.push(frame('token', { text: 'hello' }))
      await Promise.resolve()
      // A non-token frame (done) flushes the buffered token immediately, before
      // any rAF fires, and preserves token-then-done ordering.
      s.push(frame('done', {}))
      await Promise.resolve()
      s.close()
      await p
    })

    expect(token).toHaveBeenCalledTimes(1)
    expect(token).toHaveBeenCalledWith({ text: 'hello' })
    expect(token.mock.invocationCallOrder[0]).toBeLessThan(done.mock.invocationCallOrder[0])
    expect(done).toHaveBeenCalled()
  })

  it('status transitions: sending → streaming (first token) → idle (done)', async () => {
    const s = makeStreamFetch()
    global.fetch = s.fetchImpl
    const { result } = renderHook(() => useConciergeStream())
    expect(result.current.status).toBe('idle')

    let p
    await act(async () => {
      p = result.current.send({ message: 'x', history: [], context: {} }, { token: vi.fn() })
      await Promise.resolve()
    })
    expect(result.current.status).toBe('sending')

    await act(async () => {
      s.push(frame('token', { text: 'hi' }))
      await Promise.resolve()
    })
    expect(result.current.status).toBe('streaming')

    await act(async () => { s.close(); await p; raf.flush() })
    expect(result.current.status).toBe('idle')
    expect(result.current.streaming).toBe(false)
  })

  it('surfaces a status SSE event to handlers.status', async () => {
    const s = makeStreamFetch()
    global.fetch = s.fetchImpl
    const status = vi.fn()
    const { result } = renderHook(() => useConciergeStream())

    let p
    await act(async () => {
      p = result.current.send({ message: 'x', history: [], context: {} }, { status, token: vi.fn() })
      await Promise.resolve()
      s.push(frame('status', { text: 'searching for spots…' }))
      await Promise.resolve()
      s.close()
      await p
    })
    expect(status).toHaveBeenCalledWith({ text: 'searching for spots…' })
  })

  it('a real (non-abort) error sets status "error" and calls the error handler', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, body: null })
    const handlers = { error: vi.fn() }
    const { result } = renderHook(() => useConciergeStream())
    await act(async () => {
      await result.current.send({ message: 'x', history: [], context: {} }, handlers)
    })
    expect(handlers.error).toHaveBeenCalled()
    expect(result.current.status).toBe('error')
    expect(result.current.streaming).toBe(false)
  })
})
