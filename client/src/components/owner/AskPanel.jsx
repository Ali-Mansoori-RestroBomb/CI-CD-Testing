import { useCallback, useEffect, useRef, useState } from 'react';
import { useAskStream } from '../../hooks/useAskStream.js';
import Button from '../ui/Button.jsx';
import AskMessage from './AskMessage.jsx';

const SESSION_ID = 'owner-dashboard';

/**
 * Slide-over Ask panel. Use `isOpen` (preferred) or legacy `open`.
 */
export default function AskPanel({
  restaurantId,
  isOpen,
  open: openLegacy,
  onClose,
  initialQuestion = '',
}) {
  const panelOpen = isOpen ?? openLegacy ?? false;

  const { streamAsk, confirmAction, abort } = useAskStream(restaurantId);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState([]);  // queue: the model can propose several actions at once
  const [confirmBusy, setConfirmBusy] = useState(false);

  const historyRef = useRef([]);
  const [messages, setMessages] = useState([]);
  const streamTextRef = useRef('');
  const scrollRef = useRef(null);
  const lastInitialRef = useRef('');
  const runAskRef = useRef(async () => {});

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
        if (!text && !(last.statuses?.length)) {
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
      setPending([]);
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
          sessionId: SESSION_ID,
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
              const action = {
                id: ev.data.id,
                label: ev.data.label,
                tool: ev.data.tool,
                params: ev.data.params || {},
              };
              // append to the queue (dedupe by id) so multiple proposals in one turn all render
              setPending((q) => (q.some((p) => p.id === action.id) ? q : [...q, action]));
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
    [streaming, streamAsk, pushUser, appendStreamChar, finalizeAssistant]
  );

  runAskRef.current = runAsk;

  useEffect(() => {
    if (!panelOpen) {
      lastInitialRef.current = '';
      abort();
      setStreaming(false);
    }
  }, [panelOpen, abort]);

  useEffect(() => {
    if (!panelOpen) return;
    const q = (initialQuestion || '').trim();
    if (!q) return;
    if (q === lastInitialRef.current) return;
    lastInitialRef.current = q;
    runAskRef.current(q);
  }, [panelOpen, initialQuestion]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  const onSubmit = (e) => {
    e.preventDefault();
    const q = input.trim();
    if (!q) return;
    setInput('');
    lastInitialRef.current = '';
    runAsk(q);
  };

  const onConfirm = async (action) => {
    if (!action || confirmBusy) return;
    setConfirmBusy(true);
    setError(null);
    try {
      const data = await confirmAction({
        actionId: action.id,
        tool: action.tool,
        params: action.params,
        sessionId: SESSION_ID,
      });
      setPending((q) => q.filter((p) => p.id !== action.id));  // remove just this one from the queue
      const ok = data?.success !== false && data?.result?.success !== false;
      const r = data?.result;
      let msg;
      if (ok) {
        if (r?.item_name) msg = `Updated “${r.item_name}”.`;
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
    <>
      {panelOpen && (
        <button
          type="button"
          className="fixed inset-0 z-[90] bg-black/20 lg:bg-black/10"
          aria-label="Close Ask panel"
          onClick={onClose}
        />
      )}
      <div
        className={`font-chat fixed top-0 right-0 z-[100] flex h-full w-full flex-col border-l border-zinc-200/80 bg-zinc-50/95 shadow-2xl backdrop-blur-md transition-transform duration-300 ease-out sm:max-w-lg ${
          panelOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'
        }`}
        role="dialog"
        aria-labelledby="ask-panel-title"
        aria-hidden={!panelOpen}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200/80 bg-white/90 px-4 py-3.5">
          <div>
            <h2 id="ask-panel-title" className="text-[15px] font-semibold tracking-tight text-zinc-900">
              Ask your restaurant
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">Insights from your live data · confirms edits with you</p>
          </div>
          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <button
                type="button"
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900"
                onClick={() => {
                  historyRef.current = [];
                  setMessages([]);
                  setPending([]);
                }}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800"
              aria-label="Close"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">
          {messages.length === 0 && (
            <div className="mx-auto flex max-w-md flex-col items-center px-2 pt-8 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)] ring-1 ring-zinc-200/80">
                <span className="text-lg" aria-hidden>
                  ✦
                </span>
              </div>
              <p className="text-[15px] font-medium text-zinc-800">What would you like to know?</p>
              <p className="mt-2 text-sm leading-relaxed text-zinc-500">
                Ask about sales, menu performance, or reviews. Actions that change your menu still need your
                confirmation.
              </p>
            </div>
          )}
          {messages.map((msg) => (
            <AskMessage
              key={msg.id}
              message={msg}
              onFollowUp={(text) => {
                lastInitialRef.current = '';
                runAsk(text);
              }}
            />
          ))}

          {pending.map((p) => (
            <div key={p.id} className="mb-4 rounded-2xl border border-amber-200/90 bg-amber-50/90 p-4 text-sm text-amber-950 shadow-sm">
              <p className="font-medium leading-snug">{p.label}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => onConfirm(p)} disabled={confirmBusy || streaming}>
                  {confirmBusy ? 'Working…' : 'Confirm'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPending((q) => q.filter((x) => x.id !== p.id))}
                  disabled={confirmBusy}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}

          {error && (
            <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
          )}
        </div>

        <form onSubmit={onSubmit} className="shrink-0 border-t border-zinc-200/80 bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex items-end gap-2 rounded-2xl border border-zinc-200/90 bg-zinc-50/80 p-1.5 pl-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] focus-within:border-zinc-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-zinc-900/5">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={streaming ? 'Assistant is replying…' : 'Message your restaurant…'}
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
    </>
  );
}
