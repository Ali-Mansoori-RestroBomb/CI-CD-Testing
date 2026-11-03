import { getSpine } from '../services/voice/dialog/spine.instance.js';
import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildCallout } from '../services/voice/callout.js';
import { surfaceForRole } from '../services/voice/surfaceForRole.js';

/**
 * Voice endpoints. STT + intent only — the CLIENT applies the command via the existing
 * updateStatus path (full side-effects). Callout returns spoken next-item audio.
 */
export function makeKdsVoiceController({
  stt,
  tts,
  loadOrder,
  loadVoiceSettings,
  scopeGate = null,
  loadSpine = getSpine,
}) {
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
      // C3: the speaker's role picks the grammar, not this endpoint. 'kitchen' is only
      // the fallback for a role C3 does not name (a custom role).
      const surface = surfaceForRole(req.user?.role, { fallback: 'kitchen' });
      const route = routeUtterance(transcript, { surface });
      // C9: a chef asking for a table's bill or the day's sales is refused, not answered.
      if (scopeGate) {
        const { refusal } = await scopeGate.check(req, { transcript, route });
        if (refusal) return res.json({ transcript, kind: 'refused', speak: refusal.speak, intent: null });
      }
            const intent = route.kind === 'command' ? route.intent : null;
      let commandResult = null;

      if (intent && req.user?.role === 'kitchen') {
        const spine = loadSpine();

        if (!spine) {
          return res.status(503).json({ error: 'Chotu voice service is not ready' });
        }

        commandResult = await spine.runner.onReply({
          from: String(req.user.id),
          intent,
          woken: true,
        });

        if (!commandResult) {
          return res.status(409).json({
            transcript,
            kind: 'command',
            intent,
            error: 'No open question for this chef',
          });
        }
      }

      return res.json({
        transcript,
        kind: route.kind,
        intent,
        commandAccepted: !!commandResult,
      });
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
