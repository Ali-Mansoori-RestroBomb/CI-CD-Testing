import { getVoiceOutput, setVoiceOutput, canEditPrefsFor, VOICE_OUTPUTS } from '../services/voice/voicePrefs.js';

/** GET /restaurants/me/voice/prefs[?staffId=] — defaults to the caller. */
export async function getPrefs(req, res, next) {
  try {
    const staffId = req.query.staffId || req.user.id;
    if (!canEditPrefsFor(req.user, staffId)) return res.status(403).json({ error: 'Forbidden' });
    res.json({ staffId: String(staffId), output: await getVoiceOutput(req.user.restaurantId, staffId), options: VOICE_OUTPUTS });
  } catch (err) { next(err); }
}

/** PUT /restaurants/me/voice/prefs { output, staffId? } — pushed live to that person's phones. */
export async function putPrefs(req, res, next) {
  try {
    const staffId = req.body?.staffId || req.user.id;
    if (!canEditPrefsFor(req.user, staffId)) return res.status(403).json({ error: 'Forbidden' });
    if (!VOICE_OUTPUTS.includes(req.body?.output)) {
      return res.status(400).json({ error: `output must be one of ${VOICE_OUTPUTS.join(', ')}` });
    }
    const output = await setVoiceOutput(req.user.restaurantId, staffId, req.body.output);
    // A phone already running Chotu switches now, not at its next reconnect.
    req.app.get('io')?.to(`staff:${staffId}`).emit('voice:prefs', { output });
    res.json({ staffId: String(staffId), output });
  } catch (err) { next(err); }
}
