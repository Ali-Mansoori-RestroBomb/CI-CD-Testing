// Tracks the on-screen keyboard inset via the visualViewport API and exposes it
// as a `--kb-inset` CSS variable (px) on <html>. The chat composer reads it to
// rise ABOVE the keyboard without the layout jumping. `h-[100dvh]` already
// accounts for the keyboard on modern browsers; this is the precise
// belt-and-suspenders. Graceful no-op when visualViewport is absent.
import { useEffect } from 'react'

export function useViewportKeyboard() {
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport
    const root = document.documentElement
    if (!vv || !root) return

    const update = () => {
      // The keyboard eats the bottom of the layout viewport. The inset is the
      // gap between the full window height and the (shrunken, possibly offset)
      // visual viewport. Clamp at 0 so we never apply a negative padding.
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      root.style.setProperty('--kb-inset', `${Math.round(inset)}px`)
    }

    update() // seed from the current layout
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      // Reset so a non-chat route doesn't inherit a stale inset.
      root.style.setProperty('--kb-inset', '0px')
    }
  }, [])
}
