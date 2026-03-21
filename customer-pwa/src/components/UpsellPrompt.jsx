import { useState, useEffect } from 'react';

const MAX_PROMPTS = 3;
const SESSION_KEY = '__rb_upsell_count';

export default function UpsellPrompt({ suggestions, onAdd, onDismiss }) {
  const [visible, setVisible] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    const count = parseInt(sessionStorage.getItem(SESSION_KEY) || '0', 10);
    if (count >= MAX_PROMPTS || !suggestions?.length) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), 500);
    return () => clearTimeout(timer);
  }, [suggestions]);

  if (!visible || !suggestions?.length) return null;

  const item = suggestions[currentIdx];
  if (!item) return null;

  const handleAdd = () => {
    onAdd(item);
    const count = parseInt(sessionStorage.getItem(SESSION_KEY) || '0', 10);
    sessionStorage.setItem(SESSION_KEY, String(count + 1));
    if (currentIdx + 1 < suggestions.length && count + 1 < MAX_PROMPTS) {
      setCurrentIdx((i) => i + 1);
    } else {
      setVisible(false);
    }
  };

  const handleDismiss = () => {
    const count = parseInt(sessionStorage.getItem(SESSION_KEY) || '0', 10);
    sessionStorage.setItem(SESSION_KEY, String(count + 1));
    if (currentIdx + 1 < suggestions.length && count + 1 < MAX_PROMPTS) {
      setCurrentIdx((i) => i + 1);
    } else {
      setVisible(false);
      onDismiss?.();
    }
  };

  return (
    <div className="fixed bottom-20 left-0 right-0 z-40 px-4 animate-slide-up">
      <div className="mx-auto max-w-sm rounded-2xl border border-gray-200 bg-white p-4 shadow-xl">
        <p className="text-sm font-medium text-gray-700">{item.prompt || `Add ${item.name}?`}</p>
        <div className="mt-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${item.isVeg ? 'bg-green-500' : 'bg-red-500'}`} />
            <span className="text-sm font-semibold text-gray-800">{item.name}</span>
            <span className="text-sm text-gray-500">₹{item.price}</span>
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleDismiss}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 hover:bg-gray-100"
            >
              No thanks
            </button>
            <button
              onClick={handleAdd}
              className="rounded-lg bg-primary-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
            >
              Add
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
