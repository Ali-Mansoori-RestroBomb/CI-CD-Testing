// server/src/controllers/posVoiceGuest.controller.js
import { parseGuestQuestion } from '../services/voice/guest/guestQuestion.js';

/**
 * F6 (#176): what the GUEST asked the captain, heard inside the window between
 * "table chalu kar do" and the punch.
 *
 * Privacy is the design: the audio and the transcript live only in this
 * request. Nothing here writes a model, the reply never carries the transcript,
 * and log lines carry only { kinds, suggested }. That is why this route does
 * not share the turn/utterance pipeline — those log turns, misses and scope
 * refusals, all with the transcript in them.
 *
 * Fails soft: a guest question nobody answered costs nothing; a 5xx would make
 * the phone retry and pay again.
 */
export function makePosVoiceGuestController({ getStt, loadRestaurant, suggest, whisper, log = console }) {
  async function postGuest(req, res, next) {
    try {
      const rid = req.params.restaurantId;
      if (String(req.user?.restaurantId) !== String(rid)) return res.status(403).json({ error: 'Forbidden' });
      let restaurant;
      try {
        restaurant = await loadRestaurant(rid);
      } catch {
        // Never a 5xx: the phone would retry and pay again. Fixed-shape log, no err text.
        log.error('[guest-assist] failed', JSON.stringify({ stage: 'load', status: null }));
        return res.json({ suggested: false });
      }
      // Off → the route does not exist for this store, and no STT is paid for.
      if (restaurant?.flags?.posVoiceGuestAssist !== true) return res.status(404).json({ error: 'Not found' });
      if (restaurant?.settings?.fastPos?.voiceEnabled === false) return res.status(403).json({ error: 'Voice disabled' });
      const audio = req.body;
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });

      let kinds = [];
      let suggested = false;
      let stage = 'stt';
      try {
        const stt = getStt();
        if (!stt) throw new Error('STT unavailable');
        const { transcript } = await stt.transcribe(audio, { filename: 'guest.wav', contentType: 'audio/wav' });
        kinds = parseGuestQuestion(transcript);
        if (kinds.length) {
          stage = 'menu';
          const s = await suggest(rid, kinds);
          if (s) {
            stage = 'whisper';
            suggested = (await whisper({
              staffId: String(req.user.id), lineId: 'floor_guest_suggest', params: s, priority: 'routine',
            })) !== false;
          }
        }
      } catch (err) {
        // Fixed shape: err.message can carry provider text (sarvam embeds its body).
        log.error('[guest-assist] failed', JSON.stringify({ stage, status: err?.status ?? null }));
      }
      log.info('[guest-assist]', JSON.stringify({ kinds, suggested }));
      res.json({ suggested });
    } catch (err) { next(err); }
  }

  return { postGuest };
}
