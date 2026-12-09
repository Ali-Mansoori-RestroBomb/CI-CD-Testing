import MenuItem from '../models/MenuItem.js';
import { filterMenuForAI } from '../utils/menuForAI.js';
import client, { AI_MODELS } from './claudeClient.js';
import { checkAndIncrementBudget } from './claudeBudget.js';
import { getSegmentPrompt } from './segmentPrompt.service.js';

export const PRD_MOODS = ['celebratory', 'light_easy', 'adventurous', 'comfort_food', 'healthy', 'quick_bite'];
export const MOOD_LABELS = {
  celebratory: 'Celebratory',
  light_easy: 'Light & Easy',
  adventurous: 'Adventurous',
  comfort_food: 'Comfort Food',
  healthy: 'Healthy',
  quick_bite: 'Quick Bite',
};

/** Compact menu line for AI prompt: id|name|category|diet|spice|description. Diet: V=veg, N=non-veg, J=jain, Vn=vegan. */
export function buildMenuPromptLines(items) {
  return items
    .filter((i) => i.isAvailable !== false)
    .map((i) => {
      const diet = i.isJain ? 'J' : i.isVegan ? 'Vn' : i.isVeg ? 'V' : 'N';
      const spice = i.spiceLevel && i.spiceLevel !== 'none' ? `|${i.spiceLevel}` : '';
      const desc = i.description ? `|${i.description.slice(0, 60)}` : '';
      return `${i._id}|${i.name}|${i.category || ''}|${diet}${spice}${desc}`;
    })
    .join('\n');
}

/**
 * Generate mood suggestions from Claude for a given restaurant and mood label.
 * @param {string} restaurantId
 * @param {string} moodLabel - e.g. "Light & Easy" or custom text
 * @param {string} [planTier] - e.g. 'growth', 'pro', 'enterprise' for budget
 * @returns {Promise<Array<{ menuItemId, name, price, imageUrl, reason }>>}
 */
export async function generateSuggestionsForMood(restaurantId, moodLabel, planTier = 'growth', segment = null) {
  const items = await MenuItem.find({ restaurantId, isAvailable: true })
    .select('_id name description price priceVariants category imageUrl isVeg isJain isVegan spiceLevel avgRating')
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
  if (!apiKey) return fallback;
  const budget = await checkAndIncrementBudget(restaurantId, planTier);
  if (!budget.allowed) return fallback;

  const filtered = filterMenuForAI(items, moodLabel, '', []);
  const menuText = buildMenuPromptLines(filtered);
  const segmentPersona = segment ? getSegmentPrompt(segment).persona : '';
  const personaLine = segmentPersona ? `You are a ${segmentPersona} recommending dishes. ` : '';
  const prompt = `${personaLine}You are a restaurant recommender. The customer's mood is: ${moodLabel}.

Menu format: id|name|category|diet(V=veg,N=non-veg,J=jain,Vn=vegan)|spice|description
${menuText}

Respond with ONLY a JSON array of 3 to 4 objects. Each object must have: "menuItemId" (string, the id from the menu), "reason" (one short sentence). Choose items that best match the mood. Use the exact menuItemId values from the menu. Example: [{"menuItemId":"abc123","reason":"Perfect for a light bite."}]`;

  try {
    const message = await client.messages.create({
      max_tokens: 512,
      model: AI_MODELS.fast,
      messages: [{ role: 'user', content: prompt }],
    });
    const text = message.content?.[0]?.type === 'text' ? message.content[0].text : '';
    const itemById = Object.fromEntries(filtered.map((i) => [i._id.toString(), i]));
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
