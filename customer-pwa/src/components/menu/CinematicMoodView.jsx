import { useState, useEffect } from 'react';

/** Static Hinglish/regional suggestion chips – tap to fill the input (like other AI ordering UIs) */
const SUGGESTION_CHIPS = [
  'Chai ke saath kuch light',
  'Thoda spicy batao',
  'Kuch healthy',
  'Quick bite chahiye',
  'Comfort food',
  'Celebration ke liye kuch special',
];

export default function CinematicMoodView({
  restaurantName,
  onSelectMood,
  onCustomMood,
  onSkip,
  suggestionsLoading,
  initialCustomMood = '',
}) {
  const [inputText, setInputText] = useState(initialCustomMood || '');

  useEffect(() => {
    const hint = (initialCustomMood || '').trim();
    if (hint) setInputText(hint);
  }, [initialCustomMood]);

  const handleOrder = () => {
    const trimmed = inputText.trim();
    if (!trimmed || suggestionsLoading) return;
    onCustomMood(trimmed);
  };

  return (
    <div className="cinematic-enter fixed inset-0 z-50 flex flex-col bg-white">
      {/* Progress dots */}
      <div className="flex justify-center gap-2 pt-10">
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-primary-600" aria-label="Step 2 of 3" />
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
      </div>

      {/* Header */}
      <div className="px-6 pt-6 text-center">
        <h1 className="text-3xl font-bold leading-tight text-gray-900 sm:text-4xl">
          What you want to order?
        </h1>
        {restaurantName && (
          <p className="mt-1 text-base text-gray-500">{restaurantName}</p>
        )}
      </div>

      {/* Subtext: regional language support – centered */}
      <p className="mt-4 text-center text-sm text-gray-500 px-4">
        Support Hindi, English, Marathi & all regional languages
      </p>

      {/* Input + Order button */}
      <div className="mt-6 px-4">
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Type in any language…"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleOrder()}
            maxLength={150}
            disabled={suggestionsLoading}
            className="flex-1 rounded-xl border-2 border-gray-200 px-4 py-3.5 text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-primary-500 disabled:opacity-60"
            aria-label="What you want to order"
          />
          <button
            type="button"
            onClick={handleOrder}
            disabled={!inputText.trim() || suggestionsLoading}
            className="shrink-0 rounded-xl bg-primary-600 px-5 py-3.5 text-base font-semibold text-white disabled:opacity-50 hover:bg-primary-700 transition-colors"
          >
            {suggestionsLoading ? '…' : 'Order'}
          </button>
        </div>
      </div>

      {/* Static suggestion chips (tap to fill input) */}
      <div className="mt-6 px-4">
        <p className="mb-2 text-xs text-gray-400 text-center">Suggestions</p>
        <div className="flex flex-wrap justify-center gap-2">
          {SUGGESTION_CHIPS.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => setInputText(label)}
              disabled={suggestionsLoading}
              className="rounded-full border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 active:scale-95 transition-colors disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Spacer so Skip stays at bottom */}
      <div className="flex-1 min-h-[2rem]" />

      {/* Skip for now – bottom of screen */}
      <div className="shrink-0 flex justify-center pb-10 pt-4 safe-area-inset-bottom">
        <button
          type="button"
          onClick={onSkip}
          disabled={suggestionsLoading}
          className="text-sm text-gray-500 underline underline-offset-2 hover:text-gray-700"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}
