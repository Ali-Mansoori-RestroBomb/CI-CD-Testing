import { useState, useEffect, useRef } from 'react';

const CHAR_DELAY_MS = 24;
const FAST_DELAY_MS = 12;

/**
 * Returns the number of characters to show for a typewriter effect.
 * @param {string} fullText - Full message content
 * @param {boolean} isActive - Whether this message should animate (e.g. last assistant message)
 * @param {boolean} [fast] - Use faster speed
 */
export function useTypewriter(fullText, isActive, fast = false) {
  const [visibleLength, setVisibleLength] = useState(() => (isActive ? 0 : (fullText?.length ?? 0)));
  const timerRef = useRef(null);

  useEffect(() => {
    if (!isActive || typeof fullText !== 'string') {
      setVisibleLength(fullText?.length ?? 0);
      return;
    }
    setVisibleLength(0);
    const len = fullText.length;
    const delay = fast ? FAST_DELAY_MS : CHAR_DELAY_MS;

    const tick = () => {
      setVisibleLength((prev) => {
        if (prev >= len) {
          if (timerRef.current) clearInterval(timerRef.current);
          return len;
        }
        return prev + 1;
      });
    };

    timerRef.current = setInterval(tick, delay);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [fullText, isActive, fast]);

  useEffect(() => {
    if (!isActive && typeof fullText === 'string') {
      setVisibleLength(fullText.length);
    }
  }, [isActive, fullText]);

  return visibleLength;
}
