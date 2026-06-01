export async function callSlingAggregate(importId) {
  const url = `${process.env.BRAIN_URL || 'http://127.0.0.1:8080'}/internal/connect/aggregate`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Brain-Internal-Key': process.env.BRAIN_INTERNAL_KEY || '' },
      body: JSON.stringify({ importId: String(importId) }),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
