import { useEffect, useState } from 'react';

/** Tailwind's `md` breakpoint. Below this the POS is a phone layout. */
export const MD_BREAKPOINT = 768;

/**
 * True on a phone-width viewport.
 *
 * Used where a control must exist in exactly ONE place in the DOM rather than
 * being rendered twice and hidden with `md:hidden` / `hidden md:flex`. Two copies
 * of the same button are two things that can drift, and — because jsdom applies
 * no CSS — every test that looks that button up starts matching two elements.
 *
 * Defaults to FALSE when `matchMedia` is unavailable (jsdom), so a component
 * renders its wide layout in tests unless a test opts in. That keeps existing
 * suites meaningful instead of silently flipping them to the phone layout.
 */
export function useIsNarrow(maxWidth = MD_BREAKPOINT - 1) {
  const query = `(max-width: ${maxWidth}px)`;
  const [narrow, setNarrow] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const onChange = (e) => setNarrow(e.matches);
    setNarrow(mql.matches);
    // addListener is the pre-2021 Safari spelling; still worth keeping for counter tablets.
    if (mql.addEventListener) mql.addEventListener('change', onChange);
    else mql.addListener(onChange);
    return () => {
      if (mql.removeEventListener) mql.removeEventListener('change', onChange);
      else mql.removeListener(onChange);
    };
  }, [query]);

  return narrow;
}
