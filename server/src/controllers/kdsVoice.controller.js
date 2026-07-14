import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildCallout } from '../services/voice/callout.js';

/**
 * Voice endpoints. STT + intent only — the CLIENT applies the command via the existing
 * updateStatus path (full side-effects). Callout returns spoken next-item audio.
 */
export function makeKdsVoiceController({ stt, tts, loadOrder, loadVoiceSettings }) {
  function assertTenant(req, res) {
    if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
      res.status(403).json({ error: 'Forbidden' });
      return false;
    }
    return true;
  }

  async function postUtterance(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const kds = await loadVoiceSettings(req.params.restaurantId);
      if (!(kds && kds.mode === 'smart' && kds.voice && kds.voice.enabled)) {
        return res.status(403).json({ error: 'Voice disabled' });
      }
      const audio = req.body; // Buffer (express.raw audio/wav)
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });
      const { transcript } = await stt.transcribe(audio, { filename: 'utt.wav', contentType: 'audio/wav' });
      const route = routeUtterance(transcript);
      res.json({ transcript, kind: route.kind, intent: route.kind === 'command' ? route.intent : null });
    } catch (err) {
      next(err);
    }
  }

  async function postCallout(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const kds = await loadVoiceSettings(req.params.restaurantId);
      if (!(kds && kds.mode === 'smart' && kds.voice && kds.voice.enabled)) {
        return res.status(403).json({ error: 'Voice disabled' });
      }
      const { orderId } = req.body || {};
      if (!orderId) return res.status(400).json({ error: 'orderId required' });
      const order = await loadOrder(req.params.restaurantId, orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });
      const text = buildCallout(order);
      const { audio } = await tts.synthesize(text);
      res.json({ text, audioBase64: Buffer.from(audio).toString('base64') });
    } catch (err) {
      next(err);
    }
  }

  return { postUtterance, postCallout };
}
