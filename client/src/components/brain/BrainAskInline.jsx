import { useCallback, useEffect, useRef, useState } from 'react';
import { useAskStream } from '../../hooks/useAskStream.js';
import Button from '../ui/Button.jsx';
import AskMessage from '../owner/AskMessage.jsx';

const SESSION_ID = 'brain-page';

const SUGGESTED_QUESTIONS = [
  'What were my top 3 dishes this week?',
  "How's my revenue trending?",
  'Any complaints I should worry about?',
  'Which items should I promote today?',
  'Show me my peak hours',
];

/**
 * `screen` (B6.2, #213) is where the question was asked from — the follower's
 * mini chat passes the current path.
 *
 * What it does today, precisely: it gives that screen its OWN conversation, by
 * keying the session on it. Ask something on Reports and follow up there and
 * the thread holds; walk to Menu and you start a fresh one instead of
 * continuing a conversation about numbers.
 *
 * What it does NOT do: tell the model which screen you are standing on. That
 * needs a field on POST /brain/ask and a matching one in the Python agent, and
 * neither exists yet. The separation is real; the awareness is not.
 */
export default function BrainAskInline({
  restaurantId,
  screen = null,
  noteId = null,
  notebookContext = null,
}) {
  const { streamAsk, confirmAction, abort } = useAskStream(restaurantId);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  /**
   * One id for the ask AND its confirmation. They must match: a confirm sent
   * to a different session than the question it answers finds no pending
   * action, and a write the owner approved would quietly do nothing.
   */
  const sessionId = screen ? `${SESSION_ID}:${screen}` : SESSION_ID;

  const historyRef = useRef([]);
  const [messages, setMessages] = useState([]);
  const streamTextRef = useRef('');
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const previousNoteIdRef = useRef(noteId);

  const pushUser = useCallback((text) => {
    historyRef.current = [...historyRef.current, { role: 'user', content: text }];
    setMessages((m) => [...m, { id: `u_${Date.now()}`, role: 'user', content: text }]);
  }, []);

  const appendStreamChar = useCallback((chunk) => {
    streamTextRef.current += chunk;
    const text = streamTextRef.current;
    setMessages((m) => {
      const next = [...m];
      const last = next[next.length - 1];
      if (last?.role === 'assistant' && last.streaming) {
        next[next.length - 1] = { ...last, content: text };
        return next;
      }
      return next;
    });
  }, []);

  const finalizeAssistant = useCallback((followUps) => {
    const text = streamTextRef.current.trim();
    streamTextRef.current = '';
    setMessages((m) => {
      const next = [...m];
      const last = next[next.length - 1];
      if (last?.role === 'assistant' && last.streaming) {
        if (!text && !last.statuses?.length) {
          return next.slice(0, -1);
        }
        next[next.length - 1] = {
          ...last,
          content: text,
          streaming: false,
          ...(followUps?.length ? { followUps } : {}),
        };
        return next;
      }
      return next;
    });
    if (text) {
      historyRef.current = [...historyRef.current, { role: 'assistant', content: text }];
    }
  }, []);

  const runAsk = useCallback(
    async (q) => {
      const text = q.trim();
      if (!text || streaming) return;
      setError(null);
      setPending(null);
      pushUser(text);
      streamTextRef.current = '';
      setMessages((m) => [
        ...m,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: '',
          streaming: true,
          statuses: [],
        },
      ]);
      setStreaming(true);
      try {
        await streamAsk({
          question: text,
          conversationHistory: historyRef.current.slice(0, -1),
          sessionId,
          noteId,
          notebookContext,
          onSse: (ev) => {
            if (ev.type === 'token' && ev.data?.text) {
              appendStreamChar(ev.data.text);
            }
            if (ev.type === 'status' && ev.data) {
              setMessages((m) => {
                const next = [...m];
                const last = next[next.length - 1];
                if (last?.role === 'assistant' && last.streaming) {
                  next[next.length - 1] = {
                    ...last,
                    statuses: [...(last.statuses || []), ev.data],
                  };
                }
                return next;
              });
            }
            if (ev.type === 'action' && ev.data?.type === 'confirm') {
              setPending({
                id: ev.data.id,
                label: ev.data.label,
                tool: ev.data.tool,
                params: ev.data.params || {},
              });
            }
            if (ev.type === 'done') {
              const fu = ev.data?.follow_ups;
              finalizeAssistant(Array.isArray(fu) ? fu : undefined);
            }
          },
        });
      } catch (e) {
        if (e.name === 'AbortError') return;
        setError(e.message || 'Something went wrong');
        finalizeAssistant();
        setMessages((m) => {
          const next = [...m];
          const last = next[next.length - 1];
          if (last?.role === 'assistant' && last.streaming) {
            next[next.length - 1] = { ...last, streaming: false, error: true };
          }
          return next;
        });
      } finally {
        setStreaming(false);
      }
    },
  [streaming, streamAsk, pushUser, appendStreamChar, finalizeAssistant, noteId, notebookContext]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => abort();
  }, [abort]);

  // Auto-scroll on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

// Focus Ask when a Notebook note is selected.
useEffect(() => {
  if (noteId && noteId !== previousNoteIdRef.current) {
    inputRef.current?.focus();
  }

  previousNoteIdRef.current = noteId;
}, [noteId]);

  const onSubmit = (e) => {
    e.preventDefault();
    const q = input.trim();
    if (!q) return;
    setInput('');
    runAsk(q);
  };

  const onConfirm = async () => {
    if (!pending || confirmBusy) return;
    setConfirmBusy(true);
    setError(null);
    try {
      const data = await confirmAction({
        actionId: pending.id,
        tool: pending.tool,
        params: pending.params,
        sessionId,
      });
      setPending(null);
      const ok = data?.success !== false && data?.result?.success !== false;
      const r = data?.result;
      let msg;
      if (ok) {
        if (r?.item_name) msg = `Updated "${r.item_name}".`;
        else if (r?.announcement_id) msg = 'Announcement saved. Customers will see it on the menu.';
        else msg = 'Change applied.';
      } else {
        msg = r?.error || data?.error || 'Could not apply change.';
      }
      historyRef.current = [...historyRef.current, { role: 'assistant', content: msg }];
      setMessages((m) => [
        ...m,
        { id: `a_${Date.now()}`, role: 'assistant', content: msg, streaming: false },
      ]);
    } catch (e) {
      setError(e.message || 'Confirm failed');
    } finally {
      setConfirmBusy(false);
    }
  };

  if (!restaurantId) return null;

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between px-1 pb-4">
        <div>
          <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900">
            Ask Your Restaurant
          </h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            Insights from your live data &middot; confirms edits with you
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900"
            onClick={() => {
              historyRef.current = [];
              setMessages([]);
              setPending(null);
              setError(null);
              abort();
              setStreaming(false);
            }}
          >
            Clear
          </button>
        )}
            </div>

      {/* Show which Notebook note is selected for Ask */}
      {noteId && (
        <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
          Asking about a selected Notebook note. Its context will be included with your next question.
        </div>
      )}

      {/* Scrollable message area */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto rounded-t-2xl border border-b-0 border-zinc-200/80 bg-zinc-50/80 px-3 py-4 sm:px-4"
      >
        {messages.length === 0 && (
          <div className="mx-auto flex max-w-md flex-col items-center px-2 pt-6 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)] ring-1 ring-zinc-200/80">
              <span className="text-lg" aria-hidden>
                &#10022;
              </span>
            </div>
            <p className="text-[15px] font-medium text-zinc-800">What would you like to know?</p>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500">
              Ask about sales, menu performance, or reviews. Actions that change your menu still
              need your confirmation.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => runAsk(q)}
                  className="rounded-full border border-zinc-200 bg-white px-3.5 py-2 text-left text-[13px] font-medium text-zinc-700 shadow-sm transition hover:border-zinc-300 hover:bg-zinc-50 hover:shadow"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <AskMessage
            key={msg.id}
            message={msg}
            onFollowUp={(text) => runAsk(text)}
          />
        ))}

        {pending && (
          <div className="mb-4 rounded-2xl border border-amber-200/90 bg-amber-50/90 p-4 text-sm text-amber-950 shadow-sm">
            <p className="font-medium leading-snug">{pending.label}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={onConfirm} disabled={confirmBusy || streaming}>
                {confirmBusy ? 'Working\u2026' : 'Confirm'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPending(null)}
                disabled={confirmBusy}
              >
                Dismiss
              </Button>
            </div>
          </div>
        )}

        {error && (
          <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
      </div>

      {/* Input bar */}
      <form
        onSubmit={onSubmit}
        className="shrink-0 rounded-b-2xl border border-t-0 border-zinc-200/80 bg-white p-3"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-zinc-200/90 bg-zinc-50/80 p-1.5 pl-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] focus-within:border-zinc-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-zinc-900/5">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={streaming ? 'Assistant is replying\u2026' : 'Message your restaurant\u2026'}
            className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] text-zinc-900 placeholder-zinc-400 outline-none"
            disabled={streaming}
            maxLength={500}
            aria-label="Message"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm transition enabled:hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Send"
          >
            {streaming ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 19.5l15-7.5-15-7.5v6l11 1.5-11 1.5v6z" />
              </svg>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
