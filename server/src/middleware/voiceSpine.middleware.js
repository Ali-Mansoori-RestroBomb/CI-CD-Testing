import Restaurant from '../models/Restaurant.js';

/**
 * flags.posVoiceSpine is the master switch for Chotu's voice: off means no mic, no
 * STT and no voice processing for that store, whatever the plan or the store's own
 * voice settings say (PRD rollout, QA case FLAG-1).
 *
 * Read fresh on every request rather than through the 30 s plan cache, so switching
 * a store off takes effect on the next utterance. Runs before the body is parsed:
 * a store with voice off should not even receive the audio.
 */
export async function requireVoiceSpine(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId || req.params?.restaurantId;
    const restaurant = restaurantId
      ? await Restaurant.findById(restaurantId).select('flags.posVoiceSpine').lean()
      : null;
    if (restaurant?.flags?.posVoiceSpine !== true) {
      return res.status(403).json({ error: 'Voice is off for this store', code: 'VOICE_SPINE_OFF' });
    }
    next();
  } catch (err) {
    next(err);
  }
}
