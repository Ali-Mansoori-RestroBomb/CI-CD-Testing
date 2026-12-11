import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setConsent, clearConsent } from './consent.js'

// track.js is a module-level singleton (buffer, timer).
// We reset modules between tests so each test gets a fresh buffer.
// track() returns false when gated, true when event was buffered.

describe('track consent gating', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
  })

  it('no-ops (returns false) without analytics consent', async () => {
    clearConsent()
    const { track } = await import('./track.js')
    const result = track('search_submitted', { area: 'Bandra' })
    expect(result).toBe(false)
  })

  it('buffers (returns true) when analytics consent is granted', async () => {
    setConsent({ analytics: true })
    const { track } = await import('./track.js')
    const result = track('search_submitted', { area: 'Bandra' })
    expect(result).toBe(true)
  })

  it('no-ops when called with no type regardless of consent', async () => {
    setConsent({ analytics: true })
    const { track } = await import('./track.js')
    const result = track('')
    // original early return — returns undefined (falsy)
    expect(result).toBeFalsy()
  })
})
