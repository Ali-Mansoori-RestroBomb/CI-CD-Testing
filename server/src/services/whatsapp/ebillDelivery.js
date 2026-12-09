import { randomUUID } from 'crypto';
import { whatsappGateway } from './gateway.js';
import { instanceKeyFor } from './instanceKey.js';
import { getObjectStorage, putPublicObject } from '../storage.service.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
let _isSafeMode = (instanceKey) => whatsappGateway.isInSafeMode(instanceKey);
/**
 * Uploads the invoice PDF and returns its public URL, or null when this
 * install has no object storage configured (local-disk uploads/ is not
 * reliably reachable by a WhatsApp recipient outside the server's own LAN,
 * so there is no working link to send in that case — see the fallback in
 * sendEbillWhatsApp below).
 */
let _uploadInvoice = async ({ restaurantId, pdfBuffer }) => {
  if (getObjectStorage().mode === 'none') return null;
  const key = `invoices/${restaurantId}/${randomUUID()}.pdf`;
  return putPublicObject({ key, body: pdfBuffer, contentType: 'application/pdf' });
};
export function __setGatewaySend(fn) { _send = fn; }
export function __setSafeModeCheck(fn) { _isSafeMode = fn; }
export function __setUploadInvoice(fn) { _uploadInvoice = fn; }

// Defaults match the wording this file sent before templates existed — an
// owner who never opens the customization field sees no change at all.
const DEFAULT_MESSAGE_TEMPLATE = 'Your bill {invoiceNumber} from {name}. View/download: {link}';
const DEFAULT_SAFE_MODE_TEMPLATE = 'Thanks for visiting {name}! Bill {invoiceNumber}. Total ₹{total}. A detailed invoice will follow soon.';

/** {name}/{invoiceNumber}/{total}/{link} → the real values, blank string for anything missing. */
function fillTemplate(template, { name, invoiceNumber, total, link }) {
  const totalStr = total != null && Number.isFinite(Number(total)) ? String(Math.round(Number(total))) : '';
  return template
    .replaceAll('{name}', name || '')
    .replaceAll('{invoiceNumber}', invoiceNumber || '')
    .replaceAll('{total}', totalStr)
    .replaceAll('{link}', link || '');
}

/**
 * A bill is the customer's receipt for a meal just paid, so it passes the
 * gateway's 22:00-08:00 IST quiet hours (product owner's decision, B4.3 #209).
 * Every other gateway check (consent, caps, health) still applies.
 */
export async function sendEbillWhatsApp({ restaurant, customerPhone, pdfBuffer, invoiceNumber, total = null }) {
  if (!restaurant?.settings?.whatsapp?.ebillEnabled) return { status: 'blocked', reason: 'ebill_disabled' };
  if (!customerPhone) return { status: 'blocked', reason: 'no_phone' };
  const instanceKey = instanceKeyFor(restaurant);
  const name = restaurant.name || 'us';

  // New-number safe mode: send a lightweight TEXT bill instead of a PDF/link —
  // a document (or a fresh link a recipient has never seen before) from a
  // cold, un-warmed number is a higher ban risk than plain text. No upload
  // attempted here at all, warmed or not — the point of safe mode is fewer,
  // lighter sends.
  let safe = false;
  try { safe = await _isSafeMode(instanceKey); } catch { safe = false; }
  if (safe) {
    const template = restaurant.settings.whatsapp.ebillSafeModeTemplate || DEFAULT_SAFE_MODE_TEMPLATE;
    const text = fillTemplate(template, { name, invoiceNumber, total, link: '' }).replace(/\s+/g, ' ').trim();
    return _send({ instanceKey, restaurantId: restaurant._id, to: customerPhone, kind: 'text', payload: { text }, allowQuietHours: true });
  }

  const link = await _uploadInvoice({ restaurantId: restaurant._id, pdfBuffer });
  if (!link) {
    // No object storage configured for this install — there is no working
    // public URL to send, so fall back to the original native-attachment send.
    return _send({
      instanceKey,
      restaurantId: restaurant._id,
      to: customerPhone,
      kind: 'document',
      payload: {
        buffer: pdfBuffer,
        fileName: `${invoiceNumber || 'bill'}.pdf`,
        caption: `Your bill ${invoiceNumber || ''} from ${name}`.trim(),
      },
      allowQuietHours: true,
    });
  }

  const template = restaurant.settings.whatsapp.ebillMessageTemplate || DEFAULT_MESSAGE_TEMPLATE;
  const text = fillTemplate(template, { name, invoiceNumber, total, link }).replace(/\s+/g, ' ').trim();
  return _send({ instanceKey, restaurantId: restaurant._id, to: customerPhone, kind: 'text', payload: { text }, allowQuietHours: true });
}
