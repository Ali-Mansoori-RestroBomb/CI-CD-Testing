import { useEffect, useState, useCallback } from 'react';

const KEY = 'rb_audio_unlocked';

export default function useAudioUnlock() {
  const [unlocked, setUnlocked] = useState(() => {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });

  const unlock = useCallback(() => {
    try {
      const a = new Audio();
      a.muted = true;
      a.play().then(() => a.pause()).catch(() => {});
    } catch {}
    try { localStorage.setItem(KEY, '1'); } catch {}
    setUnlocked(true);
  }, []);

  useEffect(() => {
    if (unlocked) return;
    const handler = () => { unlock(); };
    window.addEventListener('click', handler, { once: true });
    return () => window.removeEventListener('click', handler);
  }, [unlocked, unlock]);

  return { unlocked, unlock };
}
