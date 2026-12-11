// Deep-Dive P2 — deterministic known-item intent. When the user SUBMITS text
// that is essentially a bare restaurant name AND there's a strong matching
// suggestion, we jump straight to /r/:slug instead of paying for a concierge
// reply. NO LLM. Conservative by design: when unsure, return false so the
// discovery path (concierge) always wins — a discovery query must NEVER be
// hijacked into a deep-dive.
const INTENT_WORDS = new Set([
  'near','nearby','best','cheap','good','great','romantic','date','vibe','vibey',
  'place','places','spot','spots','where','recommend','suggest','suggestion','hungry',
  'craving','under','budget','open','tonight','today','now','lunch','dinner','breakfast',
  'brunch','want','find','looking','something','anywhere','around','me','in',
])

export function isLikelyNameLookup(text, topSuggestion) {
  const q = (text || '').trim().toLowerCase()
  if (!q || !topSuggestion?.name || !topSuggestion?.slug) return false
  const words = q.split(/\s+/)
  if (words.length > 4) return false                       // names are short
  if (words.some((w) => INTENT_WORDS.has(w))) return false // discovery intent → not a lookup
  const name = topSuggestion.name.trim().toLowerCase()
  // strong match: query is (almost) the name — substring either direction
  return name.includes(q) || q.includes(name)
}
