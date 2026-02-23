/**
 * Fires vibration, a Web Audio chime, and a browser Notification
 * when the customer's order is ready.
 */

/** Vibrate the device (mobile only, ignored on desktop). */
function vibrate() {
  try {
    if (navigator.vibrate) {
      navigator.vibrate([200, 100, 200, 100, 200]); // three pulses
    }
  } catch (_) {}
}

/** Play a pleasant two-tone chime using the Web Audio API — no file needed. */
function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const playNote = (freq, startSec, dur) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.25, ctx.currentTime + startSec);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startSec + dur);
      osc.start(ctx.currentTime + startSec);
      osc.stop(ctx.currentTime + startSec + dur);
    };

    // D5 → A5 rising chime
    playNote(587, 0, 0.18);
    playNote(880, 0.2, 0.35);
  } catch (_) {}
}

/** Show a browser Notification (requires prior permission). */
function showBrowserNotification(orderNumber) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const n = new Notification('Order Ready!', {
      body: orderNumber
        ? `Your order #${orderNumber} is about to be served.`
        : 'Your order is about to be served.',
      icon: '/favicon.svg',
      tag: 'order-ready',           // de-dupes
      requireInteraction: false,
      vibrate: [200, 100, 200],
    });
    // Auto-close after 8 s
    setTimeout(() => n.close(), 8000);
  } catch (_) {}
}

/**
 * Call once when `orderStatus` transitions to `'ready'`.
 * Safe to call multiple times — the caller should guard with a ref.
 */
export function notifyOrderReady(orderNumber) {
  vibrate();
  playChime();
  showBrowserNotification(orderNumber);
}
