import { useState, useEffect, useRef } from 'react';
import { useTypewriter } from '../../hooks/useTypewriter.js';

const PLACEHOLDER_ROTATE_MS = 3500;

const STATIC_PLACEHOLDERS = [
  'kuch spicy dikhao...',
  'show me something sweet',
  'चाय के साथ कुछ हल्का',
  'dishes under ₹200',
  'बच्चों के लिए कुछ',
  'something light with chai',
];

const QUICK_REPLIES = [
  { label: 'Suggest something else', text: 'Suggest something else' },
  { label: 'Show me more', text: 'Show me more' },
];

function AiOrbitIcon({ className = 'h-8 w-8', spinning = false }) {
  return (
    <svg className={className} viewBox="0 0 40 40" fill="currentColor" aria-hidden>
      <text
        x="20"
        y="22"
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize="15"
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
        fill="currentColor"
      >
        AI
      </text>
      <g className={spinning ? 'ai-orbit-spin' : ''} style={{ transformOrigin: '20px 20px' }}>
        {Array.from({ length: 16 }).map((_, i) => {
          const angle = (i * 360) / 16;
          const rad = (angle * Math.PI) / 180;
          const cx = 20 + 16 * Math.cos(rad);
          const cy = 20 + 16 * Math.sin(rad);
          const r = i % 4 === 0 ? 1.8 : i % 2 === 0 ? 1.3 : 0.9;
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={r}
              fill="currentColor"
              opacity={i % 4 === 0 ? 1 : 0.5}
            />
          );
        })}
      </g>
    </svg>
  );
}

export default function SmartBar({
  restaurantId,
  menuItems = [],
  aiEnabled = false,
  bestsellers = [],
  chatMessages = [],
  chatLoading = false,
  onSendMessage,
  onSearchChange,
  onAddToCart,
  nudgeHighlight = null,
  compact = false,
  chatInputValue = '',
  onChatInputChange = () => {},
  suggestedItems = [],
  upsellItems = [],
  onExpandChange,
  expanded: expandedProp,
  getEffectivePrice = (item) => item?.price ?? 0,
}) {
  const [mode, setMode] = useState('idle');
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [iconSpin, setIconSpin] = useState(false);
  const expandRef = useRef(null);
  const bottomInputRef = useRef(null);

  useEffect(() => {
    if (mode !== 'idle') return;
    setIconSpin(true);
    const t = setTimeout(() => setIconSpin(false), 800);
    return () => clearTimeout(t);
  }, [placeholderIndex, mode]);

  useEffect(() => {
    if (expandedProp === true) {
      setMode('chat');
      if (nudgeHighlight?.prompt) {
        onChatInputChange?.(nudgeHighlight.prompt);
        onSearchChange?.(nudgeHighlight.prompt);
      }
      setTimeout(() => bottomInputRef.current?.focus(), 0);
    }
  }, [expandedProp, nudgeHighlight?.prompt, onChatInputChange, onSearchChange]);

  const placeholders = [...STATIC_PLACEHOLDERS];
  bestsellers.forEach((b) => {
    if (b?.name && b?.orderCount != null) {
      placeholders.push(`🔥 ${b.name} — ordered ${b.orderCount}x`);
    }
    if (b?.name && b?.avgRating != null && b.avgRating > 0) {
      placeholders.push(`⭐ ${b.name} — ${Number(b.avgRating).toFixed(1)}★`);
    }
  });
  const displayPlaceholder = nudgeHighlight?.message ?? placeholders[placeholderIndex % placeholders.length];

  useEffect(() => {
    if (mode !== 'idle' || placeholders.length === 0) return;
    const t = setInterval(() => {
      setPlaceholderIndex((i) => i + 1);
    }, PLACEHOLDER_ROTATE_MS);
    return () => clearInterval(t);
  }, [mode, placeholders.length]);

  const handleBarClick = () => {
    setMode('chat');
    onExpandChange?.(true);
    if (nudgeHighlight?.prompt) {
      onChatInputChange?.(nudgeHighlight.prompt);
      onSearchChange?.(nudgeHighlight.prompt);
    }
    setTimeout(() => bottomInputRef.current?.focus(), 0);
  };

  const sendAndExpand = (text) => {
    const msg = (text ?? chatInputValue)?.trim();
    if (msg && typeof onSendMessage === 'function') {
      onSendMessage(msg);
      onChatInputChange?.('');
      onSearchChange?.('');
      setMode('chat');
      onExpandChange?.(true);
    }
  };

  const handleBottomInputChange = (value) => {
    onChatInputChange?.(value);
    onSearchChange?.(value);
  };

  const handleBottomKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const msg = chatInputValue?.trim();
      if (msg && typeof onSendMessage === 'function') {
        onSendMessage(msg);
        onChatInputChange?.('');
        onSearchChange?.('');
      }
    }
  };

  const lastMsg = chatMessages[chatMessages.length - 1];
  const skipTypewriter = lastMsg?.instant === true;
  const isTypewriterActive = !chatLoading && lastMsg?.role === 'assistant' && typeof lastMsg?.content === 'string' && lastMsg.content.length > 0 && !skipTypewriter;
  const typewriterLength = useTypewriter(lastMsg?.content ?? '', isTypewriterActive);

  const handleCollapse = () => {
    setMode('idle');
    onExpandChange?.(false);
  };

  const isExpanded = expandedProp === true || mode === 'chat';
  const hasGlow = !!nudgeHighlight;

  return (
    <div className="w-full">
      <div
        className={`flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 transition-shadow ${hasGlow ? 'smart-bar-glow' : ''} ${compact ? 'py-2' : ''}`}
      >
        {isExpanded ? (
          <>
            {!compact && (
              <span className="shrink-0 text-primary-600" aria-hidden>
                <AiOrbitIcon className={compact ? 'h-7 w-7' : 'h-8 w-8'} spinning={false} />
              </span>
            )}
            <span className="min-w-0 flex-1 text-sm font-medium text-gray-700">Ask the menu</span>
            <div className="flex-1" />
            <button
              type="button"
              onClick={handleCollapse}
              className="shrink-0 rounded p-1.5 text-gray-400 hover:bg-gray-200 hover:text-gray-600"
              aria-label="Collapse"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </>
        ) : (
          <>
            {!compact && (
              <span className="shrink-0 text-primary-600" aria-hidden>
                <AiOrbitIcon className={compact ? 'h-7 w-7' : 'h-8 w-8'} spinning={iconSpin} />
              </span>
            )}
            <button
              type="button"
              onClick={handleBarClick}
              className="min-w-0 flex-1 text-left text-sm text-gray-500 placeholder-gray-400 focus:outline-none"
              aria-label="Search or ask"
            >
              <span className="block truncate">{displayPlaceholder}</span>
            </button>
          </>
        )}
      </div>

      {isExpanded && (
        <div
          ref={expandRef}
          className="smart-bar-expand mt-2 flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm"
          style={{ maxHeight: '50vh' }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-3">
            {chatMessages.length === 0 && !chatLoading && (
              <p className="text-sm text-gray-500">e.g. &quot;What&apos;s good for sharing?&quot;, &quot;Something light and veg?&quot;</p>
            )}
            {chatMessages.map((m, i) => {
              if (m.role === 'user') {
                return (
                  <div key={i} className="flex justify-end">
                    <div className="rounded-2xl rounded-br-md bg-primary-600 px-3 py-2 text-sm text-white max-w-[85%]">
                      {m.content}
                    </div>
                  </div>
                );
              }
              const isLast = i === chatMessages.length - 1;
              const showFull = isLast && m.instant === true;
              const text = showFull ? (m.content || '') : (isLast && isTypewriterActive ? (m.content || '').slice(0, typewriterLength) : (m.content || ''));
              return (
                <div key={i} className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 max-w-[85%]">
                    {text}
                    {isLast && isTypewriterActive && !m.instant && typewriterLength < (m.content || '').length && (
                      <span className="chat-cursor inline-block w-0.5 h-4 ml-0.5 align-middle bg-current" aria-hidden />
                    )}
                  </div>
                </div>
              );
            })}
            {chatLoading && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-md border border-gray-200 bg-gray-50 px-3 py-2">
                  <span className="flex gap-1">
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                    <span className="chat-typing-dot h-2 w-2 rounded-full bg-gray-400" />
                  </span>
                </div>
              </div>
            )}
            {suggestedItems.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-gray-500">Suggestions</p>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {suggestedItems.map((item) => (
                    <div
                      key={item._id}
                      className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm w-24"
                    >
                      {item.imageUrl && (
                        <img src={item.imageUrl} alt="" className="mb-1.5 h-12 w-12 rounded-lg object-cover" />
                      )}
                      <span className="text-xs font-medium text-gray-900 truncate">{item.name}</span>
                      <span className="text-xs text-gray-600">₹{getEffectivePrice(item)}</span>
                      <button
                        type="button"
                        onClick={() => typeof onAddToCart === 'function' && onAddToCart(item, 1)}
                        className="mt-1.5 rounded-lg bg-primary-600 px-2 py-1 text-xs font-medium text-white hover:bg-primary-700"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {upsellItems.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-gray-500">Pairs well with your order</p>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {upsellItems.map((item) => (
                    <div
                      key={item._id}
                      className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm w-24"
                    >
                      {item.imageUrl && (
                        <img src={item.imageUrl} alt="" className="mb-1.5 h-12 w-12 rounded-lg object-cover" />
                      )}
                      <span className="text-xs font-medium text-gray-900 truncate">{item.name}</span>
                      <span className="text-xs text-gray-600">₹{getEffectivePrice(item)}</span>
                      <button
                        type="button"
                        onClick={() => typeof onAddToCart === 'function' && onAddToCart(item, 1)}
                        className="mt-1.5 rounded-lg bg-primary-600 px-2 py-1 text-xs font-medium text-white hover:bg-primary-700"
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5 border-t border-gray-100 bg-gray-50 px-3 py-2">
            {QUICK_REPLIES.map(({ label, text }) => (
              <button
                key={label}
                type="button"
                onClick={() => sendAndExpand(text)}
                disabled={chatLoading}
                className="rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex shrink-0 gap-2 border-t border-gray-100 p-2 bg-white">
            <input
              ref={bottomInputRef}
              type="text"
              placeholder={chatMessages.length === 0 ? 'Ask anything…' : 'Follow up…'}
              value={chatInputValue}
              onChange={(e) => handleBottomInputChange(e.target.value)}
              onKeyDown={handleBottomKeyDown}
              className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              aria-label="Message"
            />
            <button
              type="button"
              onClick={() => {
                const msg = chatInputValue?.trim();
                if (msg && typeof onSendMessage === 'function') {
                  onSendMessage(msg);
                  onChatInputChange?.('');
                  onSearchChange?.('');
                }
              }}
              disabled={!chatInputValue?.trim() || chatLoading}
              className="shrink-0 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
            >
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
