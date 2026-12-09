import { describe, it, expect, vi } from 'vitest'
import { withViewTransition, supportsViewTransition } from './viewTransition'

describe('withViewTransition', () => {
  it('runs fn directly when unsupported', () => {
    const orig = document.startViewTransition
    delete document.startViewTransition
    const fn = vi.fn()
    withViewTransition(fn)
    expect(fn).toHaveBeenCalledOnce()
    if (orig) document.startViewTransition = orig
  })

  it('uses startViewTransition when present', () => {
    const svt = vi.fn((cb) => { cb(); return { finished: Promise.resolve() } })
    document.startViewTransition = svt
    const fn = vi.fn()
    withViewTransition(fn)
    expect(svt).toHaveBeenCalled()
    expect(fn).toHaveBeenCalled()
    delete document.startViewTransition
  })

  it('falls back to fn() when startViewTransition throws', () => {
    document.startViewTransition = vi.fn(() => { throw new Error('boom') })
    const fn = vi.fn()
    expect(() => withViewTransition(fn)).not.toThrow()
    expect(fn).toHaveBeenCalledOnce()
    delete document.startViewTransition
  })
})

describe('supportsViewTransition', () => {
  it('reflects presence of document.startViewTransition', () => {
    delete document.startViewTransition
    expect(supportsViewTransition()).toBe(false)
    document.startViewTransition = vi.fn()
    expect(supportsViewTransition()).toBe(true)
    delete document.startViewTransition
  })
})
