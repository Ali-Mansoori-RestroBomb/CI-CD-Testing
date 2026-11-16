// client/src/pages/owner/voice/voiceGate.js
import { hasPlanFeature } from '../../../config/plans.js';

/**
 * May this store's POS use Chotu's voice at all? flags.posVoiceSpine is the master
 * switch and the posVoice plan feature is the commercial gate, so both must be on.
 * The server enforces the same flag on every voice route (voiceSpine.middleware.js);
 * this is what stops the mic asking for permission and listening in the first place.
 */
export function voiceAgentOn(restaurant) {
  return restaurant?.flags?.posVoiceSpine === true && hasPlanFeature(restaurant, 'posVoice');
}
