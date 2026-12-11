import { renderHook } from '@testing-library/react'
import { vi, beforeEach, afterEach, describe, it, expect } from 'vitest'
import { useFinderAPI } from './useFinderAPI'

describe('useFinderAPI', () => {
  beforeEach(() => {
    localStorage.setItem('finder_device_id', 'dev-abc')
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok' })
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('adds device id header on every request', async () => {
    const { result } = renderHook(() => useFinderAPI())
    await result.current.get('/healthz')
    const headers = global.fetch.mock.calls[0][1].headers
    expect(headers['X-Finder-Device-Id']).toBe('dev-abc')
  })

  it('throws on non-ok response', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ detail: 'boom' }) })
    const { result } = renderHook(() => useFinderAPI())
    await expect(result.current.get('/x')).rejects.toThrow(/boom/)
  })
})
