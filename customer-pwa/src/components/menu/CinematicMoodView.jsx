import { useState } from 'react';
import { MOOD_OPTIONS } from '../../constants/menu.js';

const MOOD_META = {
  celebratory:   { emoji: '🎉', desc: 'Going all out tonight' },
  light_easy:    { emoji: '🥗', desc: 'Fresh and light bites' },
  adventurous:   { emoji: '🌶️', desc: 'Surprise my taste buds' },
  comfort_food:  { emoji: '🍲', desc: 'Hearty and warming' },
  healthy:       { emoji: '💪', desc: 'Clean and nutritious' },
  quick_bite:    { emoji: '⚡', desc: 'Fast and filling' },
};

export default function CinematicMoodView({
  restaurantName,
  onSelectMood,
  onCustomMood,
  onSkip,
  suggestionsLoading,
}) {
  const [selected, setSelected] = useState(null);
  const [showCustom, setShowCustom] = useState(false);
  const [customText, setCustomText] = useState('');

  const handleSelect = (value) => {
    if (suggestionsLoading) return;
    setSelected(value);
    setTimeout(() => onSelectMood(value), 280);
  };

  const handleCustomSubmit = () => {
    const trimmed = customText.trim();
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
      <div className="px-6 pb-5 pt-8">
        <h1 className="text-4xl font-bold leading-tight text-gray-900">What&apos;s your vibe?</h1>
        {restaurantName && <p className="mt-1 text-base text-gray-500">{restaurantName}</p>}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {!showCustom ? (
          <div className="grid grid-cols-2 gap-3">
            {MOOD_OPTIONS.map((opt, i) => {
              const meta = MOOD_META[opt.value] ?? { emoji: '✨', desc: '' };
              const isSelected = selected === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelect(opt.value)}
                  disabled={suggestionsLoading}
                  className={`mood-card-stagger relative flex flex-col items-center rounded-2xl border-2 p-5 text-center transition-all duration-200 active:scale-95 disabled:opacity-50 ${
                    isSelected
                      ? 'border-primary-600 bg-primary-600 text-white scale-105'
                      : 'border-gray-100 bg-gray-50 text-gray-900'
                  }`}
                  style={{ animationDelay: `${i * 60}ms` }}
                >
                  <span className="mb-2 text-3xl leading-none">{meta.emoji}</span>
                  <span className="font-semibold leading-tight">{opt.label}</span>
                  <span className={`mt-1 text-xs leading-snug ${isSelected ? 'text-orange-100' : 'text-gray-500'}`}>
                    {meta.desc}
                  </span>
                  {isSelected && (
                    <span className="check-pop absolute right-3 top-3 text-lg font-bold">✓</span>
                  )}
                </button>
              );
            })}

            {/* 7th card: Something else */}
            <button
              type="button"
              onClick={() => setShowCustom(true)}
              disabled={suggestionsLoading}
              className="mood-card-stagger flex flex-col items-center rounded-2xl border-2 border-dashed border-gray-300 bg-white p-5 text-center text-gray-600 transition-all duration-200 active:scale-95 disabled:opacity-50"
              style={{ animationDelay: `${MOOD_OPTIONS.length * 60}ms` }}
            >
              <span className="mb-2 text-3xl leading-none">✍️</span>
              <span className="font-semibold leading-tight">Something else?</span>
              <span className="mt-1 text-xs text-gray-400">Describe your mood</span>
            </button>
          </div>
        ) : (
          <div className="pt-2">
            <p className="mb-3 text-gray-600 text-sm">Tell me more about your mood</p>
            <textarea
              autoFocus
              placeholder="e.g. something light and spicy, not too heavy…"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              className="w-full rounded-2xl border-2 border-gray-200 p-4 text-gray-900 outline-none transition-colors focus:border-primary-500 resize-none"
              rows={3}
              maxLength={150}
            />
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                onClick={() => setShowCustom(false)}
                className="flex-1 rounded-2xl border-2 border-gray-200 py-3 text-sm font-medium text-gray-700"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={handleCustomSubmit}
                disabled={!customText.trim() || suggestionsLoading}
                className="flex-1 rounded-2xl bg-primary-600 py-3 text-sm font-bold text-white disabled:opacity-40"
              >
                {suggestionsLoading ? '…' : 'Get suggestions'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Skip */}
      <div className="flex justify-center pb-14 pt-3">
        <button
          type="button"
          onClick={onSkip}
          disabled={suggestionsLoading}
          className="text-sm text-gray-400 underline underline-offset-2"
        >
          Skip, show me everything
        </button>
      </div>
    </div>
  );
}
