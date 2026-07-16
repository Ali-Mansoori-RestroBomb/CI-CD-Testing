import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { getPwaBaseUrl } from './qr.service.js';

/** Public links for a restaurant's Marketing Kit QRs (review T-stand + menu tent). */
export function marketingLinks(restaurant) {
  const base = getPwaBaseUrl(restaurant.slug).replace(/\/$/, '');
  return {
    reviewUrl: `${base}/rev/${restaurant._id}`,
    menuUrl: `${base}/menu/${restaurant._id}`,
  };
}

async function qrPage(doc, { title, tagline, url, first }) {
  if (!first) doc.addPage();
  const qrSize = 300;
  const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });
  doc.moveDown(2);
  doc.fontSize(26).text(title, { align: 'center' });
  doc.moveDown(1.5);
  const imgX = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2 - qrSize / 2 + doc.page.margins.left;
  doc.image(buf, imgX, doc.y, { width: qrSize, height: qrSize });
  doc.moveDown(16);
  doc.fontSize(16).text(tagline, { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(9).fillColor('#888888').text(url, { align: 'center' });
  doc.fillColor('#000000');
}

/** Print-ready 2-page PDF: page 1 review QR (T-stand), page 2 menu QR (triangle tent). */
export async function generateMarketingQrPdf(restaurant) {
  const { reviewUrl, menuUrl } = marketingLinks(restaurant);
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  await qrPage(doc, {
    title: restaurant.name,
    tagline: 'Loved it? Scan, rate us & get a treat',
    url: reviewUrl,
    first: true,
  });
  await qrPage(doc, {
    title: restaurant.name,
    tagline: 'Scan for the menu',
    url: menuUrl,
    first: false,
  });
  doc.end();
  return bufferPromise;
}
