import { describe, it, expect } from 'vitest'
import { unlockSteps } from './locationAsk'

describe('unlockSteps', () => {
  it('returns Chrome iOS steps for CriOS UA', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1'
    const result = unlockSteps(ua)
    expect(result).toContain('Chrome')
    expect(result).toContain('iPhone')
    expect(result).not.toContain('Safari')
  })

  it('returns Firefox iOS steps for FxiOS UA', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/120.0 Mobile/15E148 Safari/604.1'
    const result = unlockSteps(ua)
    expect(result).toContain('Firefox')
    expect(result).toContain('iPhone')
    expect(result).not.toContain('Chrome')
  })

  it('returns Edge iOS steps for EdgiOS UA', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0 Mobile/15E148 Safari/604.1'
    const result = unlockSteps(ua)
    expect(result).toContain('Edge')
    expect(result).toContain('iPhone')
  })

  it('returns Safari iOS steps for plain iPhone Safari UA', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    const result = unlockSteps(ua)
    expect(result).toContain('Safari')
    expect(result).toContain('iPhone')
    expect(result).not.toContain('Chrome')
    expect(result).not.toContain('Firefox')
  })

  it('returns Android/generic steps for non-iOS UA', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36'
    const result = unlockSteps(ua)
    // Should mention the site settings or lock icon approach, not iPhone
    expect(result).not.toContain('iPhone')
  })

  it('uses navigator.userAgent when no arg is provided', () => {
    // Just verifies it runs without throwing (navigator.userAgent is the test env UA)
    expect(() => unlockSteps()).not.toThrow()
    expect(typeof unlockSteps()).toBe('string')
  })
})
