// Tests for DPDP ai-consent enforcement across useConciergeStream + useFinderAPI.
import { renderHook, act } from '@testing-library/react'
import { vi, beforeEach, afterEach, describe, it, expect } from 'vitest'
import { setConsent, clearConsent } from '../lib/consent'
import { useConciergeStream } from './useConciergeStream'
import { useFinderAPI } from './useFinderAPI'

// ── helpers ──────────────────────────────────────────────────────────────────

function grantAiConsent() {
  setConsent({ ai: true, location: false, analytics: false })
}
function revokeAiConsent() {
  // Storing a record with ai: false (rather than clearing) mirrors a user who
  // explicitly declined — clearest real-world case.
  setConsent({ ai: false, location: false, analytics: false })
}

// ── useConciergeStream: ai-consent enforcement ────────────────────────────────

describe('useConciergeStream — ai consent gate', () => {
  beforeEach(() => {
    localStorage.clear()
    // Seed device id so finderStorage.getDeviceId() returns a stable value
    localStorage.setItem('finder_device_id', 'test-device')
  })
  afterEach(() => vi.restoreAllMocks())

  it('calls the blocked handler and does NOT fetch when ai-consent is off', async () => {
    revokeAiConsent()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { result } = renderHook(() => useConciergeStream())

    const handlers = { blocked: vi.fn(), error: vi.fn(), token: vi.fn() }
    await act(async () => {
      await result.current.send({ message: 'pizza', history: [], context: {} }, handlers)
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(handlers.blocked).toHaveBeenCalledOnce()
    expect(handlers.error).not.toHaveBeenCalled()
  })

  it('calls the blocked handler when consent is entirely absent (no localStorage entry)', async () => {
    clearConsent()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { result } = renderHook(() => useConciergeStream())

    const handlers = { blocked: vi.fn() }
    await act(async () => {
      await result.current.send({ message: 'ramen', history: [], context: {} }, handlers)
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(handlers.blocked).toHaveBeenCalledOnce()
  })

  it('proceeds to fetch when ai-consent IS granted', async () => {
    grantAiConsent()
    // Mock a minimal SSE response so the stream resolves cleanly.
    const mockBody = {
      getReader: () => ({
        read: vi.fn()
          .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('event: token\ndata: {"text":"hi"}\n\n') })
          .mockResolvedValueOnce({ done: true }),
      }),
    }
    global.fetch = vi.fn().mockResolvedValue({ ok: true, body: mockBody })

    const { result } = renderHook(() => useConciergeStream())
    const handlers = { blocked: vi.fn(), token: vi.fn() }

    await act(async () => {
      await result.current.send({ message: 'sushi', history: [], context: {} }, handlers)
    })

    expect(global.fetch).toHaveBeenCalledOnce()
    expect(handlers.blocked).not.toHaveBeenCalled()
    expect(handlers.token).toHaveBeenCalledWith({ text: 'hi' })
  })
})

// ── useFinderAPI: X-Finder-No-LLM header ─────────────────────────────────────

describe('useFinderAPI — X-Finder-No-LLM header', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('finder_device_id', 'dev-abc')
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok' }),
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('sends X-Finder-No-LLM: 1 when ai-consent is off', async () => {
    revokeAiConsent()
    const { result } = renderHook(() => useFinderAPI())
    await act(async () => { await result.current.post('/recommend', { rawQuery: 'pizza' }) })

    const headers = global.fetch.mock.calls[0][1].headers
    expect(headers['X-Finder-No-LLM']).toBe('1')
  })

  it('sends X-Finder-No-LLM: 1 when consent is absent', async () => {
    clearConsent()
    const { result } = renderHook(() => useFinderAPI())
    await act(async () => { await result.current.post('/recommend', { rawQuery: 'burger' }) })

    const headers = global.fetch.mock.calls[0][1].headers
    expect(headers['X-Finder-No-LLM']).toBe('1')
  })

  it('omits X-Finder-No-LLM when ai-consent IS granted', async () => {
    grantAiConsent()
    const { result } = renderHook(() => useFinderAPI())
    await act(async () => { await result.current.post('/recommend', { rawQuery: 'tacos' }) })

    const headers = global.fetch.mock.calls[0][1].headers
    expect(headers['X-Finder-No-LLM']).toBeUndefined()
  })
})
