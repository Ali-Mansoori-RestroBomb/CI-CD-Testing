/**
 * Persistent Ask bar — route-aware placeholder and suggestions (matches dashboard spec).
 */
import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const PAGE_CONTEXT = {
  '/dashboard': {
    placeholder: 'Ask your restaurant anything…',
    suggestions: ['How was today?', 'Top sellers this week', 'Revenue this month'],
  },
  '/menu': {
    placeholder: 'Ask about your menu…',
    suggestions: ['Which dish should I promote?', 'Underperforming items?', 'Category breakdown'],
  },
  '/orders': {
    placeholder: 'Ask about orders…',
    suggestions: ['Compare today to yesterday', 'Busiest hour?', 'Average order value'],
  },
  '/reviews': {
    placeholder: 'Ask about reviews…',
    suggestions: ['What are customers complaining about?', 'Average rating trend?', 'Best reviewed dish?'],
  },
  '/analytics': {
    placeholder: 'Dig deeper…',
    suggestions: ['Why did revenue drop?', 'Top customers', 'Busiest time'],
  },
};

const DEFAULT_CONTEXT = {
  placeholder: 'Ask your restaurant anything…',
  suggestions: ['Top sellers this week', 'Revenue today', 'Any bad reviews?'],
};

export default function AskSpotlight({ onAsk, rightSlot }) {
  const [focused, setFocused] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const wrapperRef = useRef(null);
  const location = useLocation();

  const pageKey = Object.keys(PAGE_CONTEXT).find((k) => location.pathname.startsWith(k));
  const ctx = PAGE_CONTEXT[pageKey] || DEFAULT_CONTEXT;

  useEffect(() => {
    function handleClick(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setFocused(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  function handleSubmit(e) {
    e.preventDefault();
    if (!inputValue.trim()) return;
    onAsk(inputValue.trim());
    setInputValue('');
    setFocused(false);
  }

  function handleSuggestion(text) {
    onAsk(text);
    setInputValue('');
    setFocused(false);
  }

  const filtered = inputValue.trim()
    ? ctx.suggestions.filter((s) => s.toLowerCase().includes(inputValue.toLowerCase()))
    : ctx.suggestions;

  return (
    <div
      ref={wrapperRef}
      className="font-chat sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 px-4 py-2.5 backdrop-blur-sm"
    >
      <div className="flex items-center gap-3">
      <form onSubmit={handleSubmit} className="min-w-0 flex-1">
        <div className="mx-auto flex max-w-4xl items-center gap-2.5 rounded-2xl border border-zinc-200/90 bg-zinc-50/60 px-3 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all focus-within:border-zinc-300 focus-within:bg-white focus-within:shadow-md focus-within:ring-2 focus-within:ring-zinc-900/5">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary-500 to-primary-600 text-[10px] font-bold text-white shadow-sm"
            aria-hidden
          >
            AI
          </span>
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onFocus={() => setFocused(true)}
            placeholder={ctx.placeholder}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-zinc-900 placeholder-zinc-400 focus:outline-none"
            autoComplete="off"
            maxLength={500}
          />
          {inputValue.trim() && (
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-zinc-800"
            >
              Ask
            </button>
          )}
        </div>
      </form>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>

      {focused && filtered.length > 0 && (
        <div className="absolute left-4 right-4 top-full z-30 mx-auto mt-1.5 max-h-48 max-w-4xl overflow-y-auto rounded-2xl border border-zinc-200/90 bg-white py-1 shadow-lg ring-1 ring-black/5">
          {filtered.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => handleSuggestion(text)}
              className="w-full px-4 py-2.5 text-left text-[15px] text-zinc-700 transition hover:bg-zinc-50"
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
