import { AI_MODELS } from './claudeClient.js';
import realClient from './marketingLlm.js';
import { PERSONAS } from './marketingReview.service.js';

/**
 * Social content calendar — 12 Instagram-ready posts a month generated from
 * the restaurant's OWN menu, voiced by the owner's chosen AI persona.
 */

function buildCalendarPrompt(inputs) {
  const {
    restaurantName, city, persona,
    menu, dishNames, lovedDishes = [], topAspect = null,
    offers = [], festivals = [], momentum = [], season = null,
  } = inputs;
  const dishList = (menu?.dishes?.map((d) => d.name) || dishNames || []);
  const personaLine = PERSONAS[persona] ? `Caption voice: ${PERSONAS[persona]}` : 'Caption voice: warm Hinglish, casual, appetizing.';
  const lines = [
    `Create an Instagram content calendar for ${restaurantName}${city ? `, a restaurant in ${city}` : ''}${season ? ` (season: ${season})` : ''}.`,
    `Their dishes: ${dishList.slice(0, 25).join(', ')}.`,
  ];
  if (lovedDishes.length) lines.push(`Customers most love (from real reviews): ${lovedDishes.slice(0, 8).map((d) => d.name).join(', ')} — lead with these.`);
  if (topAspect) lines.push(`Their strongest aspect is ${topAspect}${topAspect !== 'food' ? ` — include a few ${topAspect} / vibe posts.` : '.'}`);
  if (momentum.length) lines.push(`Trending with their own customers lately: ${momentum.slice(0, 4).map((m) => m.name).join(', ')} — ride this.`);
  if (offers.length) lines.push(`Active offers to promote: ${offers.slice(0, 4).map((o) => `${o.label} (${o.valueText}${o.code ? `, code ${o.code}` : ''})`).join('; ')}.`);
  if (festivals.length) lines.push(`Festivals this month (make a timely post for each, dated): ${festivals.map((f) => `${f.name} on ${f.date}`).join('; ')}.`);
  lines.push(
    '',
    'Produce EXACTLY 12 posts (3 per week, weeks 1-4). Aim for a mix: ~3 most-loved-dish posts, up to 2 offer posts, up to 2 trending posts, 1-2 festival posts, rest vibe/menu. For each post give:',
    '- week (1-4)',
    '- kind: one of dish | offer | festival | momentum | vibe',
    '- date: "YYYY-MM-DD" ONLY for offer/festival posts (tie to the offer window / festival day), else ""',
    '- dishName (from their dishes, or "" for a vibe/behind-the-scenes post — max 3 of those)',
    '- caption (under 150 chars, ends with a soft CTA; for offer posts include the offer + code)',
    '- shotInstruction (ONE concrete sentence a non-photographer can follow: angle, light, prop)',
    '- hashtags (6-8, mix of dish + local Indian food tags, no # symbol needed)',
    '- bestTime (like "Tue 12:30 PM" — Indian meal-craving hours)',
    personaLine,
    // Hard language rule: captions must be Hinglish in Latin/Roman script — NOT
    // Devanagari. Personas (filmy/nawabi/tapori/shayar) set the *tone*, not the script.
    'CAPTION LANGUAGE (strict): write every caption in Hinglish — Hindi words spelled in Latin/Roman script mixed naturally with English (e.g. "ekdum mast", "aaj garam-garam try karo", "weekend plans sorted!"). NEVER use Devanagari / Hindi (देवनागरी) script anywhere. shotInstruction stays in plain simple English.',
    '',
    'Reply with ONLY a JSON array of 12 objects with keys: week, kind, date, dishName, caption, shotInstruction, hashtags, bestTime. No other text.',
  );
  return lines.join('\n');
}

const POST_KINDS = ['dish', 'offer', 'festival', 'momentum', 'vibe'];

function parseCalendar(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1) throw new Error('No JSON array in response');
  const arr = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(arr) || arr.length < 6) throw new Error('Too few posts');
  return arr.slice(0, 12).map((p, i) => ({
    week: Math.min(4, Math.max(1, parseInt(p.week, 10) || Math.floor(i / 3) + 1)),
    kind: POST_KINDS.includes(p.kind) ? p.kind : 'dish',
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? String(p.date) : '',
    dishName: String(p.dishName || '').slice(0, 80),
    caption: String(p.caption || '').slice(0, 300),
    shotInstruction: String(p.shotInstruction || '').slice(0, 300),
    hashtags: (Array.isArray(p.hashtags) ? p.hashtags : []).map((h) => String(h).replace(/^#/, '').trim()).filter(Boolean).slice(0, 8),
    bestTime: String(p.bestTime || '').slice(0, 40),
    posted: false,
  }));
}

export async function generateContentCalendar(inputs, deps = {}) {
  const claude = deps.claude || realClient;
  const message = await claude.messages.create({
    max_tokens: 3000,
    model: AI_MODELS.fast,
    messages: [{ role: 'user', content: buildCalendarPrompt(inputs) }],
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
