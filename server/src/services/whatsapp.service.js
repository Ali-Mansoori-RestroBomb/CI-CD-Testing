/**
 * Generic WhatsApp send via Twilio. Used for order alerts and review nudges.
 * Swap to Gupshup/MSG91 later by changing the HTTP call only.
 */
export async function sendWhatsApp(toPhone, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  if (!sid || !token || !from) return false;
  const to = toPhone.startsWith('+') ? toPhone : `+91${String(toPhone).replace(/\D/g, '')}`;
  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        },
        body: new URLSearchParams({
          To: `whatsapp:${to}`,
          From: from,
          Body: body,
        }).toString(),
      }
    );
    return res.ok;
  } catch (err) {
    console.error('[whatsapp] send error:', err.message);
    return false;
  }
}

/**
 * Send order-status WhatsApp. Only for preparing and ready.
 */
export async function sendOrderWhatsApp(phone, restaurantName, orderNumber, status, etaMin) {
  let body;
  if (status === 'preparing') {
    body = `🍽️  ${restaurantName}\nYour order #${orderNumber} is being prepared!${etaMin != null ? `\nEstimated time: ~${etaMin} min` : ''}`;
  } else if (status === 'ready') {
    body = `🍽️  ${restaurantName}\nYour order #${orderNumber} is ready!`;
  } else {
    return false;
  }
  return sendWhatsApp(phone, body);
}
