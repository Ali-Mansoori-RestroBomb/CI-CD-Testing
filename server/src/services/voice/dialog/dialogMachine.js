/**
 * Chotu's open-question policy, as a pure function.
 *
 * Chotu is the first thing in this codebase that SPEAKS FIRST, which means a
 * question can hang. The rules that keep that safe live here and nowhere else:
 * a reply only counts from the person actually asked, a status is only written
 * in response to a question we asked, and an unanswered question always ends at
 * a human rather than silently rotting into a false "ready".
 *
 * Pure on purpose: (state, event, now) -> { state, actions }. No sockets, no
 * clock of its own, no DB. The caller performs the actions. If you are tempted
 * to add an `if` about WHEN to ask, it belongs here, not in the runner.
 */

/** 1 initial ask + 3 re-asks. The 5th due tick escalates. */
export const MAX_ASKS = 4;

/**
 * How long after Chotu asks a question the answer may arrive WITHOUT a wake
 * word. The 2026-07-18 addendum used ~8s for a floor conversation; a chef with
 * his hands in a tandoor does not answer in eight seconds, so it is a
 * per-question parameter rather than a global constant.
 */
export const DEFAULT_REPLY_WINDOW_SEC = 90;

/**
 * Gaps double so the asks spread across the dish's remaining cook time instead
 * of landing inside one minute. At the 60s default: 60s, 120s, 240s.
 */
export function nextGapSec(asksUsed, baseGapSec) {
  return baseGapSec * Math.pow(2, Math.max(0, asksUsed - 1));
}

export function createQuestion({
  id, askedOf, about, expecting, escalateTo = null, firstAskAt, baseGapSec = 60,
  replyWindowSec = DEFAULT_REPLY_WINDOW_SEC,
}) {
  return {
    id,
    askedOf: String(askedOf),
    about,
    expecting,
    phase: 'pending',
    asksUsed: 0,
    maxAsks: MAX_ASKS,
    nextAskAt: firstAskAt,
    escalateTo: escalateTo ? String(escalateTo) : null,
    baseGapSec,
    replyWindowSec,
    replyOpenUntil: 0,
  };
}

const OPEN = new Set(['pending', 'asked']);

/**
 * A dropped thread must always reach a human. In a team that means whispering
 * it to someone else's ear; for a solo operator there IS nobody else, so it is
 * raised on screen instead. Going quiet is the one outcome never allowed —
 * it is the exact failure escalation exists to prevent.
 */
function escalate(state, lineId) {
  const actions = [{
    type: state.escalateTo ? 'ESCALATE' : 'SURFACE',
    ...(state.escalateTo
      ? { to: state.escalateTo, lineId, params: { ...state.about } }
      : { reason: lineId, about: { ...state.about } }),
  }];
  return { state: { ...state, phase: 'escalated' }, actions };
}

export function step(state, event, now) {
  if (!OPEN.has(state.phase)) return { state, actions: [] };

  switch (event.type) {
    case 'ASK_DUE': {
      if (state.asksUsed >= state.maxAsks) return escalate(state, 'escalate_no_answer');
      const asksUsed = state.asksUsed + 1;
      const nextAskAt = now + nextGapSec(asksUsed, state.baseGapSec) * 1000;
      // Asking opens (or reopens) the window in which an answer needs no wake word.
      const replyOpenUntil = now + state.replyWindowSec * 1000;
      return {
        state: { ...state, phase: 'asked', asksUsed, nextAskAt, replyOpenUntil },
        actions: [
          // replyWindowSec tells the phone to listen for the answer WITHOUT a wake
          // word — the window only exists if the device knows it is open.
          {
            type: 'WHISPER', to: state.askedOf, lineId: `ask_${state.expecting}`,
            params: { ...state.about }, replyWindowSec: state.replyWindowSec,
          },
          { type: 'SCHEDULE', at: nextAskAt },
        ],
      };
    }

    case 'REPLY': {
      // Only the person we asked can answer, and only a question we actually
      // asked can be answered. Ambient "ho gaya" must never write.
      if (String(event.from) !== state.askedOf) return { state, actions: [] };
      if (state.phase !== 'asked') return { state, actions: [] };
      // Chotu just asked, so the addressee is unambiguous and no wake word is
      // needed — but only until the window shuts. After that, answering late is
      // an ordinary command and takes the wake word like any other.
      if (!event.woken && now > state.replyOpenUntil) return { state, actions: [] };
            // Repeat: keep the question open and replay the exact prompt.
      if (event.intent === 'repeat') {
        return {
          state,
          actions: [{
            type: 'WHISPER',
            to: state.askedOf,
            lineId: `ask_${state.expecting}`,
            params: { ...state.about },
            replyWindowSec: state.replyWindowSec,
          }],
        };
      }

      // Hold: pause the dish but keep the question open for a later answer.
      if (event.intent === 'hold') {
        return {
          state,
          actions: [{
            type: 'WRITE',
            intent: event.intent,
            about: { ...state.about },
            by: String(event.from),
          }],
        };
      }

      return {
        state: { ...state, phase: 'answered' },
        actions: [{
          type: 'WRITE',
          intent: event.intent,
          about: { ...state.about },
          by: String(event.from),
        }],
      };
    }

    case 'SESSION_LOST':
      return escalate(state, 'escalate_session_lost');

    case 'CANCEL':
      return { state: { ...state, phase: 'cancelled' }, actions: [] };

    default:
      return { state, actions: [] };
  }
}
