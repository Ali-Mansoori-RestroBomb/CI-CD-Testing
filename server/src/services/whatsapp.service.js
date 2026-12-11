/**
 * WhatsApp via Meta Cloud API (WhatsApp Business Platform).
 *
 * Env vars required:
 *   META_WA_TOKEN          — Permanent System User access token from Meta Business Manager
 *   META_WA_PHONE_ID       — Phone Number ID from WhatsApp Developer Console
 *   META_WA_VERIFY_TOKEN   — Any string you choose; used to verify the webhook endpoint
 *
 * Message types:
 *   sendWhatsApp(phone, text)                 — free-form text (only within 24h service window)
 *   sendWhatsAppTemplate(phone, name, params) — approved template (for business-initiated messages)
 *
 * IMPORTANT: Daily Pulse (cron.service startDailyPulseCron), review nudges, and campaign
 * messages are business-initiated. They require an approved Meta template in production —
 * switch Daily Pulse delivery to sendWhatsAppTemplate() with your registered template name.
 * During testing/sandbox, free-form sendWhatsApp works for test numbers or opted-in chats.
 */

const META_API_VERSION = 'v22.0';
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

function _normalisePhone(phone) {
  const digits = String(phone).replace(/\D/g, '');
  // If 10 digits, prepend India country code
  if (digits.length === 10) return `91${digits}`;
  // If starts with 0, strip leading 0 and add 91
  if (digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

/**
 * Send a free-form text message.
 * Works only within the 24-hour customer service window.
 * For owner notifications (pulse, alerts), use sendWhatsAppTemplate() in production.
 */
export async function sendWhatsApp(toPhone, body) {
  const token = process.env.META_WA_TOKEN;
  const phoneId = process.env.META_WA_PHONE_ID;
  if (!token || !phoneId) return false;

  const to = _normalisePhone(toPhone);
  try {
    const res = await fetch(`${META_API_BASE}/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body },
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.error('[whatsapp] meta send error:', err?.error?.message || res.status);
    }
    return res.ok;
  } catch (err) {
    console.error('[whatsapp] send error:', err.message);
    return false;
  }
}

/**
 * Send a pre-approved Meta message template.
 * Required for all business-initiated messages (pulse, alerts, campaigns).
 *
 * @param {string} toPhone   - recipient phone
 * @param {string} name      - template name as registered in WhatsApp Manager
 * @param {Array}  components - template components array (header/body/button parameters)
 * @param {string} languageCode - default 'en'
 *
 * Example for a body-only template with 2 variables:
 *   sendWhatsAppTemplate(phone, 'daily_pulse', [
 *     { type: 'body', parameters: [{ type: 'text', text: 'value1' }, { type: 'text', text: 'value2' }] }
 *   ])
 */
export async function sendWhatsAppTemplate(toPhone, name, components = [], languageCode = 'en') {
  const token = process.env.META_WA_TOKEN;
  const phoneId = process.env.META_WA_PHONE_ID;
  if (!token || !phoneId) return false;

  const to = _normalisePhone(toPhone);
  try {
    const res = await fetch(`${META_API_BASE}/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name,
          language: { code: languageCode },
          components: components.length ? components : undefined,
        },
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.error('[whatsapp] template send error:', err?.error?.message || res.status);
    }
    return res.ok;
  } catch (err) {
    console.error('[whatsapp] template send error:', err.message);
    return false;
  }
}

/**
 * Send order-status WhatsApp.
 * Uses free-form text — customer triggered the session by placing an order,
 * so we are within the 24-hour service window.
 */
export async function sendOrderWhatsApp(phone, restaurantName, orderNumber, status, etaMin, checkNumber, tokenNumber) {
  let body;
  // Prefer the daily "Order #" (tokenNumber) the customer sees on their receipt/screen;
  // fall back to the dine-in bill number, then the permanent ORD id.
  const displayNumber = tokenNumber != null ? tokenNumber : (checkNumber || orderNumber);
  if (status === 'preparing') {
    body = `🍽️  ${restaurantName}\nYour order #${displayNumber} is being prepared!${etaMin != null ? `\nEstimated time: ~${etaMin} min` : ''}`;
  } else if (status === 'ready') {
    body = `🍽️  ${restaurantName}\nYour order #${displayNumber} is ready!`;
  } else {
    return false;
  }
  return sendWhatsApp(phone, body);
}
