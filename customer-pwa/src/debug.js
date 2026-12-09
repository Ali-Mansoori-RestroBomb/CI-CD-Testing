/**
 * Debug logger: only logs in dev (Vite) or when URL has ?debug=1
 * Use: debug('Tag', 'message', data)
 */
const DEBUG =
  import.meta.env.DEV ||
  (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1');

export function debug(tag, ...args) {
  if (DEBUG) {
    console.log(`[PWA:${tag}]`, ...args);
  }
}
