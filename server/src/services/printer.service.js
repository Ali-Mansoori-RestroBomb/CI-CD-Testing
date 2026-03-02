/**
 * Thermal receipt print. Phase 2: stub only (no hardware).
 * When implementing receipt content: use item display name as
 * item.variantLabel ? `${item.name} (${item.variantLabel})` : item.name for each line.
 */
export async function printOrderReceipt(order, restaurantName) {
  console.log(`[Printer stub] Would print order ${order.orderNumber} for ${restaurantName}`);
}

/**
 * Send PDF to a network printer (thermal or other). POSTs the buffer to printerUrl.
 * Supports printers that accept HTTP POST with application/pdf.
 */
export async function printPdfToNetwork(pdfBuffer, printerUrl) {
  const url = printerUrl?.trim();
  if (!url) {
    throw new Error('Printer URL not configured');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdfBuffer,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      throw new Error(`Printer responded with ${res.status}`);
    }
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      throw new Error('Printer request timed out');
    }
    throw err;
  }
}
