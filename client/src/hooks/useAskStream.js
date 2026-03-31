import { useCallback, useRef } from 'react';
import { useAuthStore } from '../store/authStore.js';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

/** Parse one SSE block (event + data lines). Strips CR; CRLF frames from sse-starlette are normalized before split. */
export function parseSseBlock(block) {
  let eventType = 'message';
  let dataLine = '';
  for (const raw of block.split('\n')) {
    const line = raw.replace(/\r$/, '').trimEnd();
    if (line.startsWith('event:')) eventType = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLine = line.slice(5).trim();
  }
  if (!dataLine) return null;
  try {
    return { type: eventType, data: JSON.parse(dataLine) };
  } catch {
    return { type: eventType, data: dataLine };
  }
}

/** Split buffer on blank line; supports \n\n and \r\n\r\n (default SSE framing). */
function splitSseBuf(buf) {
  const n = buf.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return n.split('\n\n');
}

/**
 * Ask Your Restaurant — POST SSE + confirm. Caller owns message state; pass conversationHistory from a ref.
 */
export function useAskStream(restaurantId) {
  const token = useAuthStore((s) => s.token);
  const abortRef = useRef(null);

  const abort = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const streamAsk = useCallback(
    async ({ question, conversationHistory, sessionId = 'owner-dashboard', onSse }) => {
      if (!restaurantId || !question?.trim()) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      const res = await fetch(`${baseURL}/restaurants/${restaurantId}/brain/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          question: question.trim(),
          sessionId,
          conversationHistory: Array.isArray(conversationHistory) ? conversationHistory : [],
        }),
        signal: ac.signal,
      });

      if (res.status === 429) {
        const j = await res.json().catch(() => ({}));
        const err = new Error(j.error || 'Daily AI limit reached');
        err.code = j.code;
        throw err;
      }

      if (res.status === 403) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Not allowed');
      }

      if (!res.ok || !res.body) {
        throw new Error('Could not start Ask stream');
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const flushCompleteFrames = (raw) => {
        const parts = splitSseBuf(raw);
        const rest = parts.pop() ?? '';
        for (const block of parts) {
          if (!block.trim()) continue;
          const parsed = parseSseBlock(block);
          if (parsed) onSse?.(parsed);
        }
        return rest;
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        buf = flushCompleteFrames(buf);
      }
      buf += dec.decode();
      if (buf.trim()) {
        for (const block of splitSseBuf(buf)) {
          if (!block.trim()) continue;
          const parsed = parseSseBlock(block);
          if (parsed) onSse?.(parsed);
        }
      }
    },
    [restaurantId, token]
  );

  const confirmAction = useCallback(
    async ({ actionId, tool, params, sessionId = 'owner-dashboard' }) => {
      const res = await fetch(`${baseURL}/restaurants/${restaurantId}/brain/ask/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ actionId, tool, params, sessionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Confirm failed');
      return data;
    },
    [restaurantId, token]
  );

  return { streamAsk, confirmAction, abort };
}

export default useAskStream;
