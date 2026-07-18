import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { AI_MODELS } from './claudeClient.js';
import realClient from './marketingLlm.js';
import { PERSONAS } from './marketingReview.service.js';
import { getPwaBaseUrl } from './qr.service.js';

/** Event Kit — AI invite text + printable poster + RSVP link. */

export const EVENT_TEMPLATES = {
  match_screening: 'a live cricket/sports match screening',
  quiz_night: 'a quiz night with prizes',
  kitty_party: 'a kitty party / ladies group afternoon',
  live_music: 'a live music evening',
  custom: 'a special event',
};

export function eventRsvpUrl(restaurant, eventId) {
  const base = getPwaBaseUrl(restaurant.slug).replace(/\/$/, '');
  return `${base}/e/${restaurant._id}/${eventId}`;
}

export async function generateEventInvite({ restaurant, template, title, eventDate, details, persona }, deps = {}) {
  const claude = deps.claude || realClient;
  const when = new Date(eventDate).toLocaleString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });
  const personaLine = PERSONAS[persona] ? `Voice: ${PERSONAS[persona]}` : 'Voice: warm Hinglish, exciting but not spammy.';
  const prompt = [
    `Write a WhatsApp invite for ${EVENT_TEMPLATES[template] || 'an event'} at ${restaurant.name}.`,
    `Event: "${title}" on ${when}.${details ? ` Details: ${details}` : ''}`,
    '',
    'Rules:',
    '- Under 500 characters. Open warmly, sell the vibe, state date/time clearly.',
    '- End EXACTLY with this line: "Seats limited — RSVP here: {RSVP_LINK}"',
    `- ${personaLine}`,
    '- At most one emoji. Output only the message.',
  ].join('\n');
  const message = await claude.messages.create({
    max_tokens: 300,
    model: AI_MODELS.fast,
    messages: [{ role: 'user', content: prompt }],
  });
  return message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
}

/** A4 poster: title, big date, details, RSVP QR. */
export async function generateEventPosterPdf(restaurant, event) {
  const url = eventRsvpUrl(restaurant, event._id);
  const qr = await QRCode.toBuffer(url, { width: 260, margin: 1, type: 'png' });

  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const when = new Date(event.eventDate).toLocaleString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });

  doc.moveDown(1);
  doc.fontSize(16).fillColor('#666666').text(restaurant.name, { align: 'center' });
  doc.moveDown(1.5);
  doc.fontSize(34).fillColor('#000000').text(event.title, { align: 'center' });
  doc.moveDown(0.8);
  doc.fontSize(18).fillColor('#333333').text(when, { align: 'center' });
  if (event.details) {
    doc.moveDown(0.8);
    doc.fontSize(13).fillColor('#555555').text(event.details, { align: 'center' });
  }
  doc.moveDown(2);
  const imgX = (doc.page.width - 260) / 2;
  doc.image(qr, imgX, doc.y, { width: 260, height: 260 });
  doc.moveDown(15);
  doc.fontSize(15).fillColor('#000000').text('Scan to save your seat', { align: 'center' });
  doc.moveDown(0.4);
  doc.fontSize(9).fillColor('#888888').text(url, { align: 'center' });
  doc.end();
  return done;
}
