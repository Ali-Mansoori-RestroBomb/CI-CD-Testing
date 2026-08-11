/**
 * LLM long-tail fallback — fires ONLY when the deterministic tier misses, so the
 * common fast path stays free. Given the raw transcript + this restaurant's menu,
 * a small model returns a strict-JSON order intent, validated against real itemIds
 * before anything reaches the cart (the model cannot invent menu items).
 *
 * Provider-agnostic: OPENAI_API_KEY → gpt-4o-mini, else ANTHROPIC_API_KEY /
 * CLAUDE_API_KEY → Claude Haiku. Returns null (feature off) when no key is set.
 */

const SYSTEM = `You convert ONE spoken Hindi/Hinglish/English restaurant order utterance into strict JSON.
Rules:
- Reply ONLY with JSON: {"intent":"add"|"remove"|"none","lines":[{"itemId":"<id from menu>","qty":<1-20>,"variantLabel":"<optional, e.g. Half>"}]}
- Use ONLY itemIds that appear in the MENU list. Never invent items.
- Map colloquial/misheard names to the closest menu item (e.g. "barbeque chicken" -> "BBQ Chicken").
- If the utterance is not an order action, reply {"intent":"none","lines":[]}.`;

function menuBlock(menu) {
  return (menu || []).slice(0, 400).map((m) => {
    const variants = (m.priceVariants || []).map((v) => v.label).filter(Boolean).join('/');
    return `${m._id}|${m.name}${m.category ? `|${m.category}` : ''}${variants ? `|${variants}` : ''}`;
  }).join('\n');
}

function extractJson(text) {
  const start = String(text || '').indexOf('{');
  const end = String(text || '').lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(String(text).slice(start, end + 1)); } catch { return null; }
}

export function createLlmFallback({
  fetchImpl = globalThis.fetch,
  openaiKey = process.env.OPENAI_API_KEY,
  anthropicKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY,
  openaiModel = process.env.VOICE_LLM_OPENAI_MODEL || 'gpt-4o-mini',
  anthropicModel = process.env.VOICE_LLM_ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001',
  timeoutMs = 3000,
} = {}) {
  const provider = openaiKey ? 'openai' : anthropicKey ? 'anthropic' : null;
  if (!provider) return null;

  async function callModel(transcript, menu) {
    const user = `MENU (id|name|category|variants):\n${menuBlock(menu)}\n\nUTTERANCE: "${transcript}"`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (provider === 'openai') {
        const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
          body: JSON.stringify({
            model: openaiModel,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
          }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const data = await res.json();
        return extractJson(data?.choices?.[0]?.message?.content);
      }
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': anthropicKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: anthropicModel,
          max_tokens: 400,
          system: SYSTEM,
          messages: [{ role: 'user', content: user }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return extractJson(data?.content?.[0]?.text);
    } catch {
      return null; // timeout / network / parse — the deterministic result stands
    } finally {
      clearTimeout(timer);
    }
  }

  /** → { intent, lines:[{itemId, qty, variantLabel?}] } with validated itemIds, or null. */
  async function parse(transcript, menu) {
    const raw = await callModel(transcript, menu);
    if (!raw || !raw.intent || raw.intent === 'none') return null;
    const valid = new Map((menu || []).map((m) => [String(m._id), m]));
    const lines = (Array.isArray(raw.lines) ? raw.lines : [])
      .filter((l) => l && valid.has(String(l.itemId)))
      .map((l) => ({
        itemId: String(l.itemId),
        qty: Math.min(20, Math.max(1, parseInt(l.qty, 10) || 1)),
        name: valid.get(String(l.itemId)).name,
        ...(l.variantLabel ? { variantHint: String(l.variantLabel) } : {}),
      }));
    if (!lines.length) return null;
    return { intent: raw.intent === 'remove' ? 'remove' : 'add', lines };
  }

  return { provider, parse };
}
