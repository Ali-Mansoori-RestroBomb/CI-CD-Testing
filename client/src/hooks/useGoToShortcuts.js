import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadCustom, buildKeyMap } from '../utils/shortcuts.js';

const isTyping = () => {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
};

/**
 * Global "go to" chords: press `g` then a letter to navigate. `?` opens the help/editor.
 * Reads the user's custom map fresh on each chord so edits apply immediately.
 * @param routes  the routes currently in the user's sidebar (letter → route is resolved live)
 * @param userId  for the per-user localStorage map
 * @param onHelp  called when `?` is pressed
 */
export default function useGoToShortcuts({ routes, userId, onHelp, enabled = true }) {
  const navigate = useNavigate();
  const pending = useRef(false);
  const timer = useRef(null);
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const onHelpRef = useRef(onHelp);
  onHelpRef.current = onHelp;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping()) return;
      if (e.key === '?') { e.preventDefault(); onHelpRef.current?.(); return; }
      const k = (e.key || '').toLowerCase();
      if (pending.current) {
        pending.current = false;
        clearTimeout(timer.current);
        if (k === 'escape') return;
        const map = buildKeyMap(routesRef.current, loadCustom(userIdRef.current));
        const to = map[k];
        if (to) { e.preventDefault(); navigate(to); }
        return;
      }
      if (k === 'g') {
        pending.current = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { pending.current = false; }, 1500);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(timer.current); };
  }, [enabled, navigate]);
}
