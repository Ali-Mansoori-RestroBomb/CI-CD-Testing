import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useViewportKeyboard } from './useViewportKeyboard'

// A minimal fake visualViewport whose resize/scroll listeners we can fire.
function makeFakeVV({ height = 800, offsetTop = 0 } = {}) {
  const listeners = {}
  return {
    height,
    offsetTop,
    addEventListener: vi.fn((type, cb) => { listeners[type] = cb }),
    removeEventListener: vi.fn((type) => { delete listeners[type] }),
    _fire(type) { listeners[type]?.() },
    _has(type) { return typeof listeners[type] === 'function' },
  }
}

const ORIG_VV = window.visualViewport
const ORIG_INNER = window.innerHeight

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  document.documentElement.style.removeProperty('--kb-inset')
})
afterEach(() => {
  Object.defineProperty(window, 'visualViewport', { value: ORIG_VV, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: ORIG_INNER, configurable: true, writable: true })
  document.documentElement.style.removeProperty('--kb-inset')
})

describe('useViewportKeyboard', () => {
  it('sets --kb-inset to 0 when there is no keyboard (viewport fills the window)', () => {
    const vv = makeFakeVV({ height: 800, offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true, writable: true })
    renderHook(() => useViewportKeyboard())
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px')
  })

  it('computes the inset on resize when a keyboard shrinks the visual viewport', () => {
    const vv = makeFakeVV({ height: 800, offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true, writable: true })
    renderHook(() => useViewportKeyboard())
    expect(vv._has('resize')).toBe(true)

    // Keyboard appears: visual viewport shrinks to 500 of an 800px window → 300px inset.
    vv.height = 500
    vv._fire('resize')
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('300px')
  })

  it('removes its listeners and resets --kb-inset on unmount', () => {
    const vv = makeFakeVV({ height: 500, offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true, writable: true })
    const { unmount } = renderHook(() => useViewportKeyboard())
    expect(vv._has('resize')).toBe(true)
    unmount()
    expect(vv.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(vv.removeEventListener).toHaveBeenCalledWith('scroll', expect.any(Function))
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px')
  })

  it('is a no-op (no crash) when visualViewport is absent', () => {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true, writable: true })
    expect(() => renderHook(() => useViewportKeyboard())).not.toThrow()
    // No inset variable written.
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('')
  })
})
