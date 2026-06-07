// Guaranteed fallback chips so the diner is NEVER stuck on a bare clarifying
// question. The concierge backend *can* emit chips (propose_replies), but the
// cheap model often asks a question in plain text with no chips — leaving the
// user with no tappable next step (feels like "no results"). When the last
// assistant turn is a question AND no chips were emitted, the route shows these
// defaults instead, keyed off what the question is asking for.
//
// Chips carry an optional emoji LABEL but send a CLEAN value (e.g. label
// "🍕 pizza" sends "pizza", "📍 near me" sends "near me") so the backend intent
// parser isn't confused by the emoji. The shape is { label, value }.

// Area / location clarifiers — a handful of common Mumbai areas + an explicit
// "near me" that the route's existing geolocation capture handles.
const AREA_CHIPS = [
  { label: 'Bandra', value: 'Bandra' },
  { label: 'Andheri', value: 'Andheri' },
  { label: 'Lower Parel', value: 'Lower Parel' },
  { label: 'Powai', value: 'Powai' },
  { label: 'Juhu', value: 'Juhu' },
  { label: '📍 near me', value: 'near me' },
]

// Kind-of-food clarifiers — when the question is narrowing a craving
// (savory/sweet, "what kind", a specific dish family).
const FOOD_CHIPS = [
  { label: '🍕 pizza', value: 'pizza' },
  { label: '🍝 pasta', value: 'pasta' },
  { label: '🧀 cheesy bites', value: 'cheesy bites' },
  { label: '🍰 dessert', value: 'dessert' },
  { label: '✨ surprise me', value: 'surprise me' },
]

// Generic last-resort clarifiers — any other question with no chips.
const GENERIC_CHIPS = [
  { label: 'surprise me', value: 'surprise me' },
  { label: 'show me options', value: 'show me options' },
  { label: 'something cheesy', value: 'something cheesy' },
  { label: 'spicy', value: 'spicy' },
  { label: 'sweet', value: 'sweet' },
]

const AREA_RE = /\b(area|where|which part|location|neighbou?rhood|near you|whereabouts)\b/i
const FOOD_RE = /savory|savoury|sweet|what kind|which type|pizza|pasta|dessert/i

// Is the last assistant turn a question we should backstop with chips?
// True when it's not currently streaming and the trimmed content ends with "?".
export function isClarifyingQuestion(text, { streaming = false } = {}) {
  if (streaming) return false
  const t = (text || '').trim()
  return t.endsWith('?')
}

// Pick fallback chips for a clarifying question. Returns [{label, value}].
// Area question → area chips; kind-of-food question → food chips; else generic.
export function fallbackChips(lastAssistantText) {
  const t = (lastAssistantText || '').trim()
  if (!t) return []
  if (AREA_RE.test(t)) return AREA_CHIPS
  if (FOOD_RE.test(t)) return FOOD_CHIPS
  return GENERIC_CHIPS
}

// Normalize a chip (string from the LLM, or a {label, value} fallback) into the
// { label, value } shape the ChipRow renders + sends. LLM string chips display
// and send as-is (no emoji stripping — the backend prompt produces clean chips).
export function normalizeChip(chip) {
  if (chip && typeof chip === 'object' && 'value' in chip) {
    return { label: chip.label ?? String(chip.value), value: String(chip.value) }
  }
  const s = String(chip ?? '')
  return { label: s, value: s }
}
