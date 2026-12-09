import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useStickToBottom } from './useStickToBottom'

// jsdom does not lay out, so a real element reports 0 for every scroll metric.
// We hand-roll a fake container with settable scrollTop/clientHeight/scrollHeight
// + a scrollTo spy, then drive the hook's scroll listener manually.
function makeFakeContainer({ scrollTop = 0, clientHeight = 500, scrollHeight = 1000 } = {}) {
  const listeners = {}
  return {
    scrollTop,
    clientHeight,
    scrollHeight,
    scrollTo: vi.fn(function ({ top } = {}) {
      // Emulate the browser landing the scroll at the requested top.
      if (typeof top === 'number') this.scrollTop = Math.min(top, this.scrollHeight - this.clientHeight)
    }),
    addEventListener: vi.fn((type, cb) => { listeners[type] = cb }),
    removeEventListener: vi.fn((type) => { delete listeners[type] }),
    // Test helper to fire a scroll event the way the DOM would.
    _fireScroll() { listeners.scroll?.() },
    _hasScrollListener() { return typeof listeners.scroll === 'function' },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('useStickToBottom', () => {
  it('returns the expected shape and a callable scrollToBottom', () => {
    const ref = { current: makeFakeContainer() }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(typeof result.current.isAtBottom).toBe('boolean')
    expect(typeof result.current.scrollToBottom).toBe('function')
  })

  it('isAtBottom is true when the container is scrolled to (near) the bottom', () => {
    // scrollTop 500 + clientHeight 500 = 1000 = scrollHeight → exactly at bottom.
    const ref = { current: makeFakeContainer({ scrollTop: 500, clientHeight: 500, scrollHeight: 1000 }) }
    const { result } = renderHook(() => useStickToBottom(ref))
    // Effect seeds isAtBottom from layout on mount.
    expect(result.current.isAtBottom).toBe(true)
  })

  it('isAtBottom stays true within the 80px threshold', () => {
    // 460 + 500 = 960; scrollHeight 1000 → 40px from bottom, within threshold.
    const ref = { current: makeFakeContainer({ scrollTop: 460, clientHeight: 500, scrollHeight: 1000 }) }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(result.current.isAtBottom).toBe(true)
  })

  it('isAtBottom is false when the user has scrolled UP beyond the threshold', () => {
    // 100 + 500 = 600; scrollHeight 1000 → 400px from bottom, well past 80px.
    const el = makeFakeContainer({ scrollTop: 100, clientHeight: 500, scrollHeight: 1000 })
    const ref = { current: el }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(result.current.isAtBottom).toBe(false)
  })

  it('updates isAtBottom when the user scrolls (via the scroll listener)', () => {
    const el = makeFakeContainer({ scrollTop: 500, clientHeight: 500, scrollHeight: 1000 })
    const ref = { current: el }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(result.current.isAtBottom).toBe(true)

    // User scrolls up, then the DOM fires a scroll event.
    act(() => { el.scrollTop = 100; el._fireScroll() })
    expect(result.current.isAtBottom).toBe(false)
  })

  it('scrollToBottom calls scrollTo({ top: scrollHeight }) and flips isAtBottom true', () => {
    const el = makeFakeContainer({ scrollTop: 100, clientHeight: 500, scrollHeight: 1000 })
    const ref = { current: el }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(result.current.isAtBottom).toBe(false)

    act(() => result.current.scrollToBottom('auto'))
    expect(el.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' })
    expect(result.current.isAtBottom).toBe(true)
  })

  it('attaches a scroll listener on mount and removes it on unmount', () => {
    const el = makeFakeContainer()
    const ref = { current: el }
    const { unmount } = renderHook(() => useStickToBottom(ref))
    expect(el._hasScrollListener()).toBe(true)
    expect(el.addEventListener).toHaveBeenCalledWith('scroll', expect.any(Function), { passive: true })
    unmount()
    expect(el.removeEventListener).toHaveBeenCalledWith('scroll', expect.any(Function))
  })

  it('guards a null ref (no throw, defaults at-bottom)', () => {
    const ref = { current: null }
    const { result } = renderHook(() => useStickToBottom(ref))
    expect(result.current.isAtBottom).toBe(true)
    // scrollToBottom is a no-op but must not throw.
    expect(() => act(() => result.current.scrollToBottom())).not.toThrow()
  })
})
