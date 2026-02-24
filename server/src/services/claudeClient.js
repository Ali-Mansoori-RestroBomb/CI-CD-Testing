import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY,
});

export const AI_MODELS = {
  /** Fast/cheap: mood suggestions, menu chat */
  fast: process.env.CLAUDE_MODEL_FAST || process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001',
  /** Smart: weekly digest, complex analysis */
  smart: process.env.CLAUDE_MODEL_SMART || 'claude-sonnet-4-6',
};

export default client;
