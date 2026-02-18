import Anthropic from '@anthropic-ai/sdk';
import MenuItem from '../models/MenuItem.js';
import { checkAndIncrement } from './claudeBudget.js';

export const PRD_MOODS = ['celebratory', 'light_easy', 'adventurous', 'comfort_food', 'healthy', 'quick_bite'];
export const MOOD_LABELS = {
  celebratory: 'Celebratory',
  light_easy: 'Light & Easy',
  adventurous: 'Adventurous',
  comfort_food: 'Comfort Food',
  healthy: 'Healthy',
  quick_bite: 'Quick Bite',
};

/**
 * Generate mood suggestions from Claude for a given restaurant and mood label.
 * @param {string} restaurantId
 * @param {string} moodLabel - e.g. "Light & Easy" or custom text
 * @returns {Promise<Array<{ menuItemId, name, price, imageUrl, reason }>>}
 */
export async function generateSuggestionsForMood(restaurantId, moodLabel) {
  const items = await MenuItem.find({ restaurantId, isAvailable: true })
    .select('_id name description price priceVariants category imageUrl')
    .sort({ category: 1, sortOrder: 1 })
    .lean();
  if (items.length === 0) return [];

  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  const fallback = items.slice(0, 4).map((i) => ({
    menuItemId: i._id,
    name: i.name,
    price: i.price,
    imageUrl: i.imageUrl,
    reason: 'Featured for your mood',
  }));
  if (!apiKey || !checkAndIncrement()) return fallback;

  const menuText = items
    .map((i) => `id=${i._id} name=${i.name} category=${i.category} description=${i.description || ''}`)
    .join('\n');
  const anthropic = new Anthropic({ apiKey });
  const prompt = `You are a restaurant recommender. The customer's mood is: ${moodLabel}.

Menu (one per line, id is the menu item id):
${menuText}

Respond with ONLY a JSON array of 3 to 4 objects. Each object must have: "menuItemId" (string, the id from the menu), "reason" (one short sentence). Choose items that best match the mood. Use the exact menuItemId values from the menu. Example: [{"menuItemId":"abc123","reason":"Perfect for a light bite."}]`;

  try {
    const message = await anthropic.messages.create({
      max_tokens: 512,
      model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-5-20250929',
      messages: [{ role: 'user', content: prompt }],
    });
    const text = message.content?.[0]?.type === 'text' ? message.content[0].text : '';
    const itemById = Object.fromEntries(items.map((i) => [i._id.toString(), i]));
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    const arr = jsonMatch ? JSON.parse(jsonMatch[0]) : [];
    const suggestions = (Array.isArray(arr) ? arr : [])
      .slice(0, 4)
      .filter((s) => s && s.menuItemId)
      .map((s) => {
        const id = String(s.menuItemId);
        const item = itemById[id];
        if (!item) return null;
        return {
          menuItemId: item._id,
          name: item.name,
          price: item.price,
          imageUrl: item.imageUrl,
          reason: s.reason || 'Great for your mood',
        };
      })
      .filter(Boolean);
    return suggestions.length > 0 ? suggestions : fallback;
  } catch (err) {
    console.error('[moodPresets] Claude error:', err.message);
    return fallback;
  }
}
