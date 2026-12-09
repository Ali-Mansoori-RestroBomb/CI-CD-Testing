import { useRef, useEffect } from 'react';
import ChatMessageContent from './ChatMessageContent.jsx';
import { useTypewriter } from '../../hooks/useTypewriter.js';

const QUICK_REPLIES = [
  { label: 'Add to cart', text: 'Add it' },
  { label: 'Place order', text: 'Place order' },
  { label: 'Suggest something else', text: 'Suggest something else' },
];

export default function MenuChatDrawer({
  open,
  onClose,
  messages,
  inputValue,
  onInputChange,
  onSend,
  onQuickReply,
  loading,
  suggestedItems = [],
  onSuggestedItemClick,
  onQuickAdd,
  onPlaceOrderConfirm,
  onPlaceOrderCancel,
  placing = false,
}) {
  const scrollRef = useRef(null);
  const lastMsg = messages[messages.length - 1];
  const isTypewriterActive = !loading && lastMsg?.role === 'assistant' && typeof lastMsg?.content === 'string' && lastMsg.content.length > 0;
  const typewriterLength = useTypewriter(lastMsg?.content ?? '', isTypewriterActive);

  useEffect(() => {
    if (!open || !scrollRef.current) return;
    const el = scrollRef.current;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [open, messages.length, loading, isTypewriterActive ? typewriterLength : 0]);

  if (!open) return null;

  const lastSuggestedIndex = messages.reduce((acc, m, i) => {
    if (m.role === 'assistant' && m.suggestedItemIds?.length > 0) return i;
    return acc;
  }, -1);

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-black/40"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Ask the menu"
    >
      <div
        className="mt-auto flex max-h-[85vh] flex-col rounded-t-2xl bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-4 py-3">
          <h3 className="text-lg font-semibold text-gray-900">Ask the menu</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 transition-colors"
            aria-label="Close"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Only this area scrolls vertically; products row has its own horizontal scroll */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 space-y-4"
        >
          {messages.length === 0 && !loading && (
            <p className="text-sm text-gray-500">
              e.g. &quot;What&apos;s good for sharing?&quot;, &quot;Something light and veg?&quot;
            </p>
          )}

          {messages.map((m, i) => {
            if (m.type === 'place_order_confirm') {
              const itemCount = m.payload?.itemCount ?? 0;
              return (
                <div key={`confirm-${i}`} className="flex justify-start">
                  <div className="flex max-w-[85%] flex-col gap-3 rounded-2xl rounded-bl-md border border-gray-200 bg-gray-50 px-4 py-3 shadow-sm">
                    <p className="text-sm font-medium text-gray-800">
                      Should I place the order with {itemCount} {itemCount === 1 ? 'item' : 'items'}?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => typeof onPlaceOrderConfirm === 'function' && onPlaceOrderConfirm()}
                        disabled={placing}
                        className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
                      >
                        {placing ? 'Placing…' : 'Place order'}
                      </button>
                      <button
                        type="button"
                        onClick={() => typeof onPlaceOrderCancel === 'function' && onPlaceOrderCancel()}
                        disabled={placing}
                        className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            const isUser = m.role === 'user';
            const showSuggestions = !isUser && i === lastSuggestedIndex && suggestedItems.length > 0 && typeof onSuggestedItemClick === 'function';
            return (
              <div key={i} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} max-w-[85%]`}>
                  <div className={`flex ${isUser ? 'flex-row-reverse' : 'flex-row'} items-end gap-2`}>
                    {!isUser && (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-600" aria-hidden>
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                    )}
                    <div
                      className={`rounded-2xl px-4 py-2.5 text-sm ${
                        isUser
                          ? 'rounded-br-md bg-primary-600 text-white'
                          : 'rounded-bl-md border border-gray-200 bg-white text-gray-900 shadow-sm'
                      }`}
                    >
                      {isUser ? (
                        <ChatMessageContent text={m.content} />
                      ) : (
                        <>
                          <ChatMessageContent
                            text={
                              i === messages.length - 1 && isTypewriterActive
                                ? (m.content || '').slice(0, typewriterLength)
                                : (m.content || '')
                            }
                          />
                          {i === messages.length - 1 && isTypewriterActive && typewriterLength < (m.content || '').length && (
                            <span className="chat-cursor inline-block w-0.5 h-4 ml-0.5 align-middle bg-current" aria-hidden />
                          )}
                        </>
                      )}
                      {i === messages.length - 1 && m.content && (
                        <p className={`mt-1 text-xs ${isUser ? 'text-primary-200' : 'text-gray-400'}`}>
                          Just now
                        </p>
                      )}
                    </div>
                  </div>
                  {showSuggestions && (
                    <div className="mt-2 ml-10 flex w-full max-w-full min-w-0 flex-col gap-2">
                      <p className="text-xs text-gray-500 ml-1">Should I add these to your order?</p>
                      <div
                        className="flex flex-nowrap gap-2 overflow-x-auto overflow-y-hidden pb-1 min-h-0"
                        style={{ maxHeight: '9rem', WebkitOverflowScrolling: 'touch' }}
                      >
                        {suggestedItems.map((item) => (
                          <div
                            key={item._id}
                            role="button"
                            tabIndex={0}
                            onClick={() => onSuggestedItemClick(item)}
                            onKeyDown={(e) => e.key === 'Enter' && onSuggestedItemClick(item)}
                            className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm active:bg-gray-50 w-28"
                          >
                            {item.imageUrl && (
                              <img
                                src={item.imageUrl}
                                alt=""
                                className="mb-2 h-12 w-12 rounded-lg object-cover"
                              />
                            )}
                            <span className="text-sm font-medium text-gray-900 truncate">{item.name}</span>
                            <span className="text-xs text-gray-600">₹{item.price}</span>
                            <div className="mt-2 flex gap-1 items-center">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  typeof onQuickAdd === 'function' && onQuickAdd(item);
                                }}
                                className="rounded-lg bg-primary-600 px-2 py-1 text-xs font-medium text-white"
                              >
                                Add
                              </button>
                              <span className="text-xs text-gray-400">or tap to view</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex justify-start">
              <div className="flex items-end gap-2 max-w-[85%]">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-600" aria-hidden>
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div className="rounded-2xl rounded-bl-md border border-gray-200 bg-white px-4 py-3 shadow-sm">
                  <span className="flex gap-1">
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {typeof onQuickReply === 'function' && (
          <div className="flex shrink-0 gap-2 overflow-x-auto overflow-y-hidden border-t border-gray-200 px-3 py-2 bg-gray-50 scrollbar-hide">
            {QUICK_REPLIES.map(({ label, text }) => (
              <button
                key={label}
                type="button"
                onClick={() => onQuickReply(text)}
                disabled={loading}
                className="shrink-0 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50 transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="flex shrink-0 gap-2 border-t border-gray-200 p-3 bg-gray-50">
          <input
            type="text"
            placeholder="Ask about the menu…"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && onSend()}
            className="flex-1 rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 bg-white"
            aria-label="Message"
          />
          <button
            type="button"
            onClick={onSend}
            disabled={!inputValue.trim() || loading}
            className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
