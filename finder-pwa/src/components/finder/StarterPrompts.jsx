// Empty-state starter prompts — a time-aware greeting + a few tappable chips that
// kick off the conversation. Shown only on a fresh, direct /chat open (no hero
// handoff and no user turn yet); hidden the moment a real conversation starts.

// Time-of-day greeting from the local hour. Kept tiny + deterministic so it can
// be unit-tested by stubbing Date if needed.
export function timeAwareGreeting(hour = new Date().getHours()) {
  if (hour >= 5 && hour < 11) return 'Morning! Breakfast or chai?'
  if (hour >= 11 && hour < 16) return "Lunchtime — what's the craving?"
  if (hour >= 16 && hour < 21) return 'Hungry this evening?'
  return 'Late-night cravings?'
}

// A short, opinionated set of openers. Tapping one starts the conversation.
// These strings are also SENT as chat messages — keep them emoji-free so the
// message text stays clean. Icons are rendered beside the chip in the UI.
export const STARTER_PROMPTS = [
  'sasta pizza aas-paas',
  'date night in bandra under ₹1500',
  'best biryani near me',
  'group ke saath decide karna hai?',
]

export function StarterPrompts({ onPick, disabled = false }) {
  return (
    <div className="msg-in shrink-0 self-start max-w-[92%] flex flex-col gap-3">
      <p className="text-cream text-base leading-snug">{timeAwareGreeting()}</p>
      <div className="flex flex-wrap gap-2">
        {STARTER_PROMPTS.map((p) => (
          <button key={p} type="button" disabled={disabled}
            onClick={() => !disabled && onPick(p)}
            className="btn-pill bg-canvas-700 text-cream text-caption px-3 py-1.5 border border-acid/40 disabled:opacity-50">
            {p}
          </button>
        ))}
      </div>
    </div>
  )
}
