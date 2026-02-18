import crypto from 'crypto';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import Table from '../models/Table.js';

export function generateTableToken(restaurantId, tableId) {
  const payload = `${restaurantId}:${tableId}:${Date.now()}`;
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export function getQrUrlForToken(restaurantId, token) {
  const base = process.env.CLIENT_URL || 'http://localhost:5173';
  return `${base}/r/${restaurantId}/t/${token}`;
}

/** Base URL for customer-facing PWA (waitlist view, etc.). */
export function getPwaBaseUrl() {
  return process.env.PWA_URL || process.env.CUSTOMER_PWA_URL || process.env.CLIENT_URL || 'http://localhost:5174';
}

export function getWaitlistCounterUrl(restaurantId) {
  const base = getPwaBaseUrl().replace(/\/$/, '');
  return `${base}/w/${restaurantId}`;
}

export async function generateWaitlistCounterQRPdf(restaurantId, restaurantName = 'Restaurant') {
  const url = getWaitlistCounterUrl(restaurantId);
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

export async function generateQRPdf(restaurantId, restaurantName = 'Restaurant') {
  const tables = await Table.find({ restaurantId, isActive: true }).sort({
    tableNumber: 1,
  });
  if (tables.length === 0) {
    return null;
  }

  const doc = new PDFDocument({ size: 'A4', margin: 30 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageWidth = doc.page.width - 60;
  const cellWidth = pageWidth / 2;
  const cellHeight = 180;
  const qrSize = 120;

  doc.fontSize(16).text(restaurantName, { align: 'center' });
  doc.moveDown();

  let x = 30;
  let y = doc.y;
  let count = 0;

  for (const table of tables) {
    const url = table.qrUrl || getQrUrlForToken(restaurantId, table.qrToken);
    const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });
    const col = count % 2;
    const row = Math.floor(count / 2);
    const px = x + col * cellWidth + (cellWidth - qrSize) / 2;
    const py = y + row * cellHeight;
    doc.image(buf, px, py, { width: qrSize, height: qrSize });
    doc.fontSize(12).text(`Table ${table.tableNumber}${table.label ? ` - ${table.label}` : ''}`, px, py + qrSize + 8, {
      width: qrSize,
      align: 'center',
    });

    count += 1;
    if (count % 4 === 0 && count < tables.length) {
      doc.addPage();
      y = 30;
    }
  }

  doc.end();
  return bufferPromise;
}

export async function generateSingleTableQRPdf(table, restaurantId, restaurantName = 'Restaurant') {
  const url = table.qrUrl || getQrUrlForToken(restaurantId, table.qrToken);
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
