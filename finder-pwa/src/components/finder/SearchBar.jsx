import { Mic } from 'lucide-react'
// SearchBar — the front-door free-form input.
// • Cycling placeholder (typewriter-ish) when not focused/typed
// • Voice mic via Web Speech API (en-IN), pulses cyan while listening
// • Submit on Enter or tap the flame arrow
// • Animated acid-green scanning border on focus

import { useEffect, useRef, useState } from 'react'
import { track } from '../../lib/track'

// Short enough to fit at 390px without clipping (≤ 22 chars).
const PLACEHOLDERS = [
  'late-night chai?',
  'lazy sunday lunch?',
  'first-date safe?',
  'bday for 6 of us?',
  'rooftop, big view?',
  'cheap veg thali?',
  '1am khar craving?',
  'rainy comfort food?',
]

function useCyclingPlaceholder() {
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % PLACEHOLDERS.length), 2800)
    return () => clearInterval(t)
  }, [])
  return PLACEHOLDERS[i]
}

function getRecognition() {
  const Cls =
    (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null
  if (!Cls) return null
  const r = new Cls()
  r.continuous = false
  r.interimResults = false
  r.lang = 'en-IN'
  return r
}

export function SearchBar({ value, onChange, onSubmit, autoFocus = false }) {
  const placeholder = useCyclingPlaceholder()
  const [listening, setListening] = useState(false)
  const [focused, setFocused] = useState(false)
  const recRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  const canVoice = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop()
      setListening(false)
      return
    }
    const rec = getRecognition()
    if (!rec) return
    recRef.current = rec
    rec.onresult = (e) => {
      const t = Array.from(e.results).map((r) => r[0].transcript).join(' ').trim()
      if (t) onChange(t)
    }
    rec.onend = () => setListening(false)
    rec.onerror = () => setListening(false)
    track('voice_used', {})
    rec.start()
    setListening(true)
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && value.trim()) {
      e.preventDefault()
      onSubmit(value.trim())
    }
  }

  return (
    <div
      className={[
        'relative w-full rounded-card overflow-hidden transition-all duration-300',
        focused ? 'shadow-[0_0_0_2px_#c4ff00]' : 'shadow-none',
      ].join(' ')}
    >
      {/* Animated scanning gradient border when focused */}
      {focused && (
        <span
          aria-hidden
          className="absolute inset-0 rounded-card pointer-events-none"
          style={{
            background:
              'conic-gradient(from 0deg at 50% 50%, #c4ff00, #00d9ff, #ff007a, #ea580c, #c4ff00)',
            opacity: 0.35,
            filter: 'blur(18px)',
            animation: 'spin 6s linear infinite',
          }}
        />
      )}

      <div
        className={[
          'relative flex items-center gap-1.5 bg-canvas-700 backdrop-blur',
          'pl-4 pr-1.5 py-1',
        ].join(' ')}
        style={{ borderRadius: 24 }}
      >
        <input
          ref={inputRef}
          data-testid="search-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="flex-1 min-w-0 bg-transparent outline-none py-4 text-cream placeholder:text-cream-dim display lowercase placeholder:font-display tight text-[22px] sm:text-h2"
        />

        {canVoice && (
          <button
            onClick={toggleVoice}
            aria-label={listening ? 'stop listening' : 'voice input'}
            className={[
              'shrink-0 size-11 rounded-full flex items-center justify-center transition-all',
              listening
                ? 'bg-cyan text-canvas shadow-glow-cyan animate-pulse'
                : 'bg-canvas-600 text-cream hover:bg-canvas-500',
            ].join(' ')}
          >
            {listening ? <span className="text-lg">◉</span> : <Mic size={16} aria-hidden />}
          </button>
        )}

        <button
          onClick={() => value.trim() && onSubmit(value.trim())}
          disabled={!value.trim()}
          aria-label="search"
          className={[
            'shrink-0 size-11 rounded-full flex items-center justify-center transition-all',
            value.trim()
              ? 'bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame'
              : 'bg-canvas-600 text-cream-dim',
          ].join(' ')}
        >
          <span className="text-lg font-bold">→</span>
        </button>
      </div>

      {/* Hint micro-text */}
      <div className="absolute -bottom-6 left-2 text-micro font-mono uppercase tracking-[0.18em] text-cream-dim">
        {listening ? '◉ listening · en-in' : focused ? 'enter to submit' : 'ask anything · in any language'}
      </div>

      <style>{`@keyframes spin{to{transform:rotate(360deg);}}`}</style>
    </div>
  )
}
