// Web Speech API dictation. Returns a stop() fn, or null if unsupported.
export function isVoiceSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition)
}

export function startDictation({ onResult, onEnd, onError, lang = 'en-IN' } = {}) {
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
  if (!SR) return null
  const rec = new SR()
  rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1
  let final = ''
  rec.onresult = (e) => {
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript
      if (e.results[i].isFinal) final += t; else interim += t
    }
    onResult?.((final + interim).trim())
  }
  rec.onerror = (e) => onError?.(e)
  rec.onend = () => onEnd?.(final.trim())
  try { rec.start() } catch { return null }
  return () => { try { rec.stop() } catch { /* already stopped */ } }
}
