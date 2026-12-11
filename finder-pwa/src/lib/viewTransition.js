// Wrap a DOM-mutating callback (e.g. a react-router navigate) in a View Transition
// when supported; otherwise just run it. Zero-dep, graceful.
//
// View Transitions API is Baseline (Oct 2025). When present, the shared
// `view-transition-name` on the hero input + chat composer makes the box MORPH
// across the route change instead of a hard cut. When absent (older browsers,
// jsdom), fn() runs synchronously so the navigation still happens.
export function withViewTransition(fn) {
  if (typeof document !== 'undefined' && document.startViewTransition) {
    try {
      return document.startViewTransition(() => { fn() })
    } catch {
      fn()
      return null
    }
  }
  fn()
  return null
}

export const supportsViewTransition = () =>
  typeof document !== 'undefined' && !!document.startViewTransition
