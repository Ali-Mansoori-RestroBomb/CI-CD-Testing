import claudeClient, { AI_MODELS } from './claudeClient.js';

/**
 * Marketing Kit LLM — routes generation through the sling brain
 * (POST /brain/marketing/complete → the brain's provider chain, OpenAI-compatible
 * primary per env). Exposes the same `.messages.create()` shape the marketing
 * services already use, so tests keep injecting fakes unchanged.
 *
 * Resilience: the review flow runs at a customer's table — if the brain is
 * down and a Claude key exists, fall back to direct Claude unless
 * MARKETING_LLM_FALLBACK=none.
 */

const BRAIN_URL = process.env.BRAIN_URL || 'http://127.0.0.1:8080';
const COMPLETE_TIMEOUT_MS = 30000;

async function brainComplete(prompt, maxTokens) {
  const res = await fetch(`${BRAIN_URL}/brain/marketing/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, max_tokens: maxTokens }),
    signal: AbortSignal.timeout(COMPLETE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`brain ${res.status}`);
  const data = await res.json();
  if (!data?.text) throw new Error('brain returned empty text');
  return data.text;
}

export const marketingLlm = {
  messages: {
    async create({ messages, max_tokens = 300 }) {
      const prompt = messages?.[0]?.content || '';
      try {
        const text = await brainComplete(prompt, max_tokens);
        return { content: [{ type: 'text', text }] };
      } catch (brainErr) {
        const fallbackAllowed =
          process.env.MARKETING_LLM_FALLBACK !== 'none' &&
          (process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY);
        if (!fallbackAllowed) {
          const e = new Error(`Marketing LLM unavailable (${brainErr.message})`);
          e.status = 503;
          throw e;
        }
        console.warn('[marketingLlm] brain unavailable, falling back to direct Claude:', brainErr.message);
        return claudeClient.messages.create({ model: AI_MODELS.fast, max_tokens, messages });
      }
    },
  },
};

export default marketingLlm;
