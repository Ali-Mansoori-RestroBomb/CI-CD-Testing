import crypto from 'crypto';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import Table from '../models/Table.js';

/** Generate a cryptographically random table QR token (no arguments). */
export function generateTableToken() {
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * Get the PWA root domain for subdomain URLs (slug.restrobomb.com).
 * Uses PWA_DOMAIN env, or derives from CLIENT_URL (e.g. https://app.restrobomb.com → restrobomb.com).
 */
function getPwaRootDomain() {
  const explicit = process.env.PWA_DOMAIN ? process.env.PWA_DOMAIN.trim().toLowerCase() : null;
  if (explicit) return explicit;
  const clientUrl = process.env.CLIENT_URL || '';
  try {
    const u = new URL(clientUrl);
    const parts = u.hostname.toLowerCase().split('.');
    if (parts.length >= 2) return parts.slice(-2).join('.');
  } catch (_) {}
  return null;
}

/**
 * Build the customer PWA URL for a table QR code.
 * When restaurant has a slug, returns https://<slug>.<domain>/r/<restaurantId>/t/<token>
 * (domain from PWA_DOMAIN or derived from CLIENT_URL).
 * @param {string} restaurantId
 * @param {string} token - table qrToken
 * @param {string} [slug] - restaurant slug (subdomain), e.g. "textbomb"
 */
export function getQrUrlForToken(restaurantId, token, slug = null, tableType = null) {
  const isCounter = tableType === 'counter';
  const path = isCounter
    ? `/r/${restaurantId}/counter/${token}`
    : `/r/${restaurantId}/t/${token}`;
  const pwaDomain = getPwaRootDomain();
  if (pwaDomain && slug && String(slug).trim()) {
    const subdomain = String(slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (subdomain) {
      const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'http';
      return `${protocol}://${subdomain}.${pwaDomain}${path}`;
    }
  }
  const base = process.env.PWA_URL || process.env.CUSTOMER_PWA_URL || process.env.CLIENT_URL || 'http://localhost:5174';
  return `${base.replace(/\/$/, '')}${path}`;
}

/** Base URL for customer-facing PWA (waitlist view, etc.). Optional slug for subdomain mode. */
export function getPwaBaseUrl(slug = null) {
  const pwaDomain = getPwaRootDomain();
  if (pwaDomain && slug && String(slug).trim()) {
    const subdomain = String(slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (subdomain) {
      const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'http';
      return `${protocol}://${subdomain}.${pwaDomain}`;
    }
  }
  return process.env.PWA_URL || process.env.CUSTOMER_PWA_URL || process.env.CLIENT_URL || 'http://localhost:5174';
}

export function getWaitlistCounterUrl(restaurantId, slug = null) {
  const base = getPwaBaseUrl(slug).replace(/\/$/, '');
  return `${base}/w/${restaurantId}`;
}

export function getDeliveryUrl(restaurantId, slug = null) {
  const base = getPwaBaseUrl(slug).replace(/\/$/, '');
  return `${base}/r/${restaurantId}/delivery`;
}

export async function generateDeliveryQRPng(restaurantId, slug = null, size = 'medium') {
  const sizes = { small: 200, medium: 400, large: 800 };
  const px = sizes[size] || sizes.medium;
  const url = getDeliveryUrl(restaurantId, slug);
  return QRCode.toBuffer(url, { width: px, margin: 2, type: 'png' });
}

export async function generateWaitlistCounterQRPdf(restaurantId, restaurantName = 'Restaurant', slug = null) {
  const url = getWaitlistCounterUrl(restaurantId, slug);
  const qrSize = 200;
  const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.fontSize(18).text(restaurantName, { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(14).text('Waitlist counter', { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(10).text('Customers scan to see the current waitlist and estimated wait times.', { align: 'center' });
  doc.moveDown(1);
  const imgX = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2 - qrSize / 2 + doc.page.margins.left;
  doc.image(buf, imgX, doc.y, { width: qrSize, height: qrSize });
  doc.moveDown(1);
  doc.fontSize(10).text('Scan to view waitlist', { align: 'center' });
  doc.end();
  return bufferPromise;
}

export async function generateQRPdf(restaurantId, restaurantName = 'Restaurant', slug = null) {
  const tables = await Table.find({ restaurantId, isActive: true }).sort({
    floorOrWing: 1,
    tableNumber: 1,
  });
  if (tables.length === 0) {
    return null;
  }

  // Group tables by zone/floor for organized output
  const groups = new Map();
  for (const table of tables) {
    const zone = table.floorOrWing || 'Tables';
    if (!groups.has(zone)) groups.set(zone, []);
    groups.get(zone).push(table);
  }

  const doc = new PDFDocument({ size: 'A4', margin: 30 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const margin = 30;
  const pageWidth = doc.page.width - margin * 2;
  const pageHeight = doc.page.height - margin * 2;
  const cols = 2;
  const rows = 3;
  const cellWidth = pageWidth / cols;
  const qrSize = 130;
  const cellHeight = qrSize + 40; // QR + label + spacing

  // Title on first page
  doc.fontSize(18).font('Helvetica-Bold').text(restaurantName, { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(10).font('Helvetica').fillColor('#666666').text('Table QR Codes', { align: 'center' });
  doc.fillColor('#000000');
  doc.moveDown(0.5);

  let curY = doc.y;
  let colIdx = 0;
  let isFirstItem = true;

  function ensureSpace(needed) {
    if (curY + needed > doc.page.height - margin) {
      doc.addPage();
      curY = margin;
      return true;
    }
    return false;
  }

  for (const [zone, zoneTables] of groups) {
    // Zone header
    const headerHeight = 30;
    ensureSpace(headerHeight + cellHeight);

    if (!isFirstItem) {
      curY += 10; // spacing before zone header
    }

    // Draw zone header with a subtle background
    doc.save();
    doc.roundedRect(margin, curY, pageWidth, 22, 4).fill('#f3f4f6');
    doc.restore();
    doc.fontSize(11).font('Helvetica-Bold').fillColor('#374151')
      .text(zone, margin + 10, curY + 5, { width: pageWidth - 20 });
    doc.fillColor('#000000').font('Helvetica');
    curY += headerHeight;
    colIdx = 0;

    for (const table of zoneTables) {
      // Check if we need a new page
      if (colIdx === 0) {
        ensureSpace(cellHeight);
      }

      const url = getQrUrlForToken(restaurantId, table.qrToken, slug, table.tableType);
      const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });

      const cellX = margin + (colIdx % cols) * cellWidth;
      const imgX = cellX + (cellWidth - qrSize) / 2;

      doc.image(buf, imgX, curY, { width: qrSize, height: qrSize });

      // Label: just the table label (not "Table X - Label")
      const label = table.tableType === 'counter' ? (table.label || 'Counter') : (table.label || `Table ${table.tableNumber}`);
      doc.fontSize(11).font('Helvetica-Bold')
        .text(label, imgX, curY + qrSize + 6, { width: qrSize, align: 'center' });

      colIdx++;
      if (colIdx >= cols) {
        colIdx = 0;
        curY += cellHeight;
      }

      isFirstItem = false;
    }

    // If we ended mid-row, advance to next row
    if (colIdx > 0) {
      colIdx = 0;
      curY += cellHeight;
    }
  }

  doc.end();
  return bufferPromise;
}

export async function generateSingleTableQRPdf(table, restaurantId, restaurantName = 'Restaurant', slug = null) {
  const url = getQrUrlForToken(restaurantId, table.qrToken, slug, table.tableType);
  const qrSize = 200;
  const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.fontSize(18).text(restaurantName, { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(14).text(`Table ${table.tableNumber}${table.label ? ` — ${table.label}` : ''}`, { align: 'center' });
  doc.moveDown(1);
  const imgX = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2 - qrSize / 2 + doc.page.margins.left;
  doc.image(buf, imgX, doc.y, { width: qrSize, height: qrSize });
  doc.moveDown(1);
  doc.fontSize(10).text('Scan to order', { align: 'center' });
  doc.end();
  return bufferPromise;
}

/**
 * Find-or-create the store's single "Counter Pickup" table (tableType 'counter'),
 * backfilling a qrToken if missing. One home for the counter-token logic, shared
 * by public resolveCounter and the self-order QR generators.
 */
export async function getOrCreateCounterTable(restaurantId) {
  let table = await Table.findOne({ restaurantId, tableType: 'counter', isActive: true });
  if (!table) {
    table = await Table.create({
      restaurantId,
      tableType: 'counter',
      tableNumber: 0,
      label: 'Counter Pickup',
      isActive: true,
      qrToken: `counter_${restaurantId}_${Date.now()}`,
    });
  } else if (!table.qrToken) {
    table.qrToken = `counter_${restaurantId}_${Date.now()}`;
    await table.save();
  }
  return table;
}

const SELF_ORDER_TAGLINE = 'Scan to order · pay at counter · sit anywhere';

/** Preview payload for the self-order QR. `restaurant` needs { _id, slug }. */
export async function getSelfOrderQrPayload(restaurant) {
  const table = await getOrCreateCounterTable(restaurant._id);
  const url = getQrUrlForToken(restaurant._id, table.qrToken, restaurant.slug, 'counter');
  const pngDataUrl = await QRCode.toDataURL(url, { width: 320, margin: 1 });
  return { url, pngDataUrl };
}

/** Printable A4 PDF of the self-order QR. `restaurant` needs { _id, name, slug }. */
export async function generateSelfOrderQRPdf(restaurant) {
  const table = await getOrCreateCounterTable(restaurant._id);
  const url = getQrUrlForToken(restaurant._id, table.qrToken, restaurant.slug, 'counter');
  const qrSize = 260;
  const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.moveDown(2);
  doc.fontSize(26).text(restaurant.name || 'Restaurant', { align: 'center' });
  doc.moveDown(1.5);
  const imgX = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2 - qrSize / 2 + doc.page.margins.left;
  doc.image(buf, imgX, doc.y, { width: qrSize, height: qrSize });
  doc.moveDown(1.5);
  doc.fontSize(14).text(SELF_ORDER_TAGLINE, { align: 'center' });
  doc.end();
  return bufferPromise;
}
