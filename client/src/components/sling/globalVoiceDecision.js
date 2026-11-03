// client/src/components/sling/globalVoiceDecision.js
// Pure: what the app-wide Chotu mic does with one server reply. Split out of
// GlobalVoiceMic so the role rules are testable without a microphone.
//
// #265: this used to assume every speaker was on the floor. A chef's
// utterance that missed the kitchen grammar fell to the "number → open that
// table" default and navigated the kitchen screen into Fast POS, and words the
// server sent back to be SPOKEN (a scope refusal, a table-status answer) were
// dropped for everyone.
import { numberFromSpeech } from '../../pages/owner/voice/posVoiceLogic.js';

export const LINES = Object.freeze({
  wake: 'Haan boliye',
  openTableFirst: 'Pehle table kholo — boliye: table chaar ka order le',
  // #267: the server answers cart reads from the table / the floor (they come back as
  // `speak`). Reaching speak_total/speak_order means it had nothing to read — ask which
  // table instead of sending the person to another screen.
  whichTable: 'Kaunsa table? Boliye — table chaar ka total kitna hai',
  kitchenUseBoard: 'Kitchen screen pe ticket ka DONE dabaiye',
  cannotAskHere: 'Yeh main yahan nahi bata sakta.',
});

const ORDERISH = new Set(['add_line', 'add_multi', 'punch', 'remove_line', 'cancel_order', 'hold_order', 'set_mode', 'set_customer', 'clarify']);
/** Kitchen actions that need a ticket in hand — the global mic has none. */
const KITCHEN_TICKET = new Set(['mark_ready', 'hold', 'skip', 'callout_next', 'callout_repeat']);

/**
 * @param {{ role?: string, canAsk?: boolean, action?: object|null, kind?: string,
 *           transcript?: string, question?: string, speak?: string }} r
 * @returns {{ type: 'none' }
 *   | { type: 'speak', text: string, earcon?: boolean }
 *   | { type: 'ask', question: string }
 *   | { type: 'open_table', table: number|string, then: object|null }
 *   | { type: 'open_counter' }}
 */
export function decideGlobalVoice({ role, canAsk = false, action = null, kind, transcript = '', question, speak } = {}) {
  const kitchen = role === 'kitchen';

  // The server already chose the words — say them, whoever is speaking.
  if (speak) return { type: 'speak', text: speak };
  if (action?.action === 'speak' && action.text) return { type: 'speak', text: action.text };

  if (kind === 'question' && (question || transcript)) {
    return canAsk ? { type: 'ask', question: question || transcript } : { type: 'speak', text: LINES.cannotAskHere };
  }
  if (!action) return { type: 'none' };
  if (action.action === 'wake_only') return { type: 'speak', text: LINES.wake, earcon: true };

  // Whoever was talking. Above the kitchen rules, which would otherwise leave a chef in silence.
  if (action.action === 'clarify' && action.reason === 'not_heard' && action.text) return { type: 'speak', text: action.text };

  if (kitchen) {
    // A chef is never sent to Fast POS. "None" with a reason that is not a
    // miss means the grammar understood a ticket command — point at the board.
    if (KITCHEN_TICKET.has(action.action)) return { type: 'speak', text: LINES.kitchenUseBoard };
    if (action.action === 'none' && action.reason === 'no_current_order') return { type: 'speak', text: LINES.kitchenUseBoard };
    return { type: 'none' };
  }

  switch (action.action) {
    case 'open_table': return { type: 'open_table', table: action.table, then: action.then || null };
    case 'open_counter': return { type: 'open_counter' };
    case 'speak_total': case 'speak_order': return { type: 'speak', text: LINES.whichTable };
    // #267: nothing usable was heard — say so and ask again, instead of a table nudge.
    case 'clarify':
      if (action.reason === 'not_heard' && action.text) return { type: 'speak', text: action.text };
      return { type: 'speak', text: LINES.openTableFirst };
    default:
      if (ORDERISH.has(action.action)) return { type: 'speak', text: LINES.openTableFirst };
      // A question, however it is worded, is not a table number.
      if (action.reason === 'ask' || action.reason === 'out_of_scope') return { type: 'none' };
      {
        const n = numberFromSpeech(transcript);
        if (n != null) return { type: 'open_table', table: n, then: null };
      }
      return { type: 'none' };
  }
}

/** Socket event from server readyNotice.js (READY_NOTICE_EVENT there). */
export const READY_NOTICE_EVENT = 'chotu:order_ready';

/** Who serves the food. Mirrors FLOOR_ROLES in server readyNotice.js. */
const FLOOR_ROLES = new Set(['owner', 'manager', 'supervisor', 'captain', 'cashier']);

/**
 * Pure: is this `chotu:order_ready` notice for the person looking at the app?
 * The server's readyNoticeTargets rule, applied on the viewer's side (#265):
 * the captain who punched it is told; with nobody named (a customer's own
 * order) every floor screen is; the kitchen never is, and neither is whoever
 * just marked it ready.
 */
export function readyNoticeForViewer(notice, { userId, role } = {}) {
  if (!notice?.text || !userId) return false;
  if (!FLOOR_ROLES.has(role)) return false;
  const me = String(userId);
  if (notice.readyBy && String(notice.readyBy) === me) return false;
  if (notice.punchedBy) return String(notice.punchedBy) === me;
  return true;
}
