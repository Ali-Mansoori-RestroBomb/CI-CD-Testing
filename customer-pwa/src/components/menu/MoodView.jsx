import { useState } from 'react';
import { MOOD_OPTIONS } from '../../constants/menu.js';

export default function MoodView({
  restaurantName,
  onSelectMood,
  onCustomMood,
  onSkip,
  suggestionsLoading,
}) {
  const [customText, setCustomText] = useState('');

  const handleCustomSubmit = () => {
    const trimmed = customText.trim();
    if (!trimmed || suggestionsLoading) return;
    onCustomMood?.(trimmed);
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">{restaurantName}</h1>
      <p className="mb-6 text-gray-600">What&apos;s your vibe today?</p>
      <div className="mb-6 flex flex-wrap justify-center gap-3">
        {MOOD_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onSelectMood(opt.value)}
            disabled={suggestionsLoading}
            className="rounded-full bg-primary-600 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="mb-6 w-full max-w-sm">
        <label htmlFor="custom-mood" className="mb-1 block text-center text-sm text-gray-600">
          Or describe your mood
        </label>
        <div className="flex gap-2">
          <input
            id="custom-mood"
            type="text"
            placeholder="e.g. something light and veg"
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCustomSubmit()}
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            maxLength={150}
          />
          <button
            type="button"
            onClick={handleCustomSubmit}
            disabled={!customText.trim() || suggestionsLoading}
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Get suggestions
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onSkip}
        className="text-sm font-medium text-gray-600 underline"
      >
        Skip, show me everything
      </button>
    </div>
  );
}
