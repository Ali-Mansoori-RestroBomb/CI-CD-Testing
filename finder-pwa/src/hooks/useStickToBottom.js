// Smart auto-scroll discipline for the concierge chat. Tracks whether the
// scroll container is at/near the bottom so callers only auto-scroll on new
// content when the user is already pinned there — a user who scrolled UP to
// re-read an earlier card never gets yanked back down mid-stream.
import { useCallback, useEffect, useState } from 'react'

// Treat anything within this many px of the bottom as "at bottom" — covers
// sub-pixel rounding + the small gap a fresh token adds before we re-measure.
const BOTTOM_THRESHOLD = 80

export function useStickToBottom(containerRef) {
  // Default true so the chat opens pinned to the latest (and an empty/short
  // conversation that never scrolls is always considered at-bottom).
  const [isAtBottom, setIsAtBottom] = useState(true)

  const computeAtBottom = useCallback((el) => {
    if (!el) return true
    return el.scrollTop + el.clientHeight >= el.scrollHeight - BOTTOM_THRESHOLD
  }, [])

  const scrollToBottom = useCallback(
    (behavior = 'smooth') => {
      const el = containerRef.current
      if (!el) return
      el.scrollTo({ top: el.scrollHeight, behavior })
      setIsAtBottom(true)
    },
    [containerRef],
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = () => setIsAtBottom(computeAtBottom(el))
    // Seed the initial state from the current layout, then listen.
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [containerRef, computeAtBottom])

  return { isAtBottom, scrollToBottom }
}
