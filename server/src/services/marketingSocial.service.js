import { AI_MODELS } from './claudeClient.js';
import realClient from './marketingLlm.js';
import { PERSONAS } from './marketingReview.service.js';

/**
 * Social content calendar — 12 Instagram-ready posts a month generated from
 * the restaurant's OWN menu, voiced by the owner's chosen AI persona.
 */

function buildCalendarPrompt({ restaurantName, city, dishNames, persona }) {
  const personaLine = PERSONAS[persona] ? `Caption voice: ${PERSONAS[persona]}` : 'Caption voice: warm Hinglish, casual, appetizing.';
  return [
    `Create an Instagram content calendar for ${restaurantName}${city ? `, a restaurant in ${city}` : ''}.`,
    `Their dishes: ${dishNames.slice(0, 25).join(', ')}.`,
    '',
    'Produce EXACTLY 12 posts (3 per week, weeks 1-4). For each post give:',
    '- week (1-4)',
    '- dishName (from their dishes, or "" for a vibe/behind-the-scenes post — max 3 of those)',
    '- caption (under 150 chars, ends with a soft CTA)',
    '- shotInstruction (ONE concrete sentence a non-photographer can follow: angle, light, prop)',
    '- hashtags (6-8, mix of dish + local Indian food tags, no # symbol needed)',
    '- bestTime (like "Tue 12:30 PM" — Indian meal-craving hours)',
    personaLine,
    // Hard language rule: captions must be Hinglish in Latin/Roman script — NOT
    // Devanagari. Personas (filmy/nawabi/tapori/shayar) set the *tone*, not the script.
    'CAPTION LANGUAGE (strict): write every caption in Hinglish — Hindi words spelled in Latin/Roman script mixed naturally with English (e.g. "ekdum mast", "aaj garam-garam try karo", "weekend plans sorted!"). NEVER use Devanagari / Hindi (देवनागरी) script anywhere. shotInstruction stays in plain simple English.',
    '',
    'Reply with ONLY a JSON array of 12 objects with keys: week, dishName, caption, shotInstruction, hashtags, bestTime. No other text.',
  ].join('\n');
}

function parseCalendar(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1) throw new Error('No JSON array in response');
  const arr = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(arr) || arr.length < 6) throw new Error('Too few posts');
  return arr.slice(0, 12).map((p, i) => ({
    week: Math.min(4, Math.max(1, parseInt(p.week, 10) || Math.floor(i / 3) + 1)),
    dishName: String(p.dishName || '').slice(0, 80),
    caption: String(p.caption || '').slice(0, 300),
    shotInstruction: String(p.shotInstruction || '').slice(0, 300),
    hashtags: (Array.isArray(p.hashtags) ? p.hashtags : []).map((h) => String(h).replace(/^#/, '').trim()).filter(Boolean).slice(0, 8),
    bestTime: String(p.bestTime || '').slice(0, 40),
    posted: false,
  }));
}

export async function generateContentCalendar({ restaurantName, city, dishNames, persona }, deps = {}) {
  const claude = deps.claude || realClient;
  const message = await claude.messages.create({
    max_tokens: 3000,
    model: AI_MODELS.fast,
    messages: [{ role: 'user', content: buildCalendarPrompt({ restaurantName, city, dishNames, persona }) }],
  });
  const text = message.content?.[0]?.type === 'text' ? message.content[0].text : '';
  return parseCalendar(text);
}

export function currentMonthKey(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
}

/** Week-of-month (1-4, clamped) in IST — used by the weekly report. */
export function currentWeekOfMonth(date = new Date()) {
  const day = Number(date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(8, 10));
  return Math.min(4, Math.ceil(day / 7));
}
