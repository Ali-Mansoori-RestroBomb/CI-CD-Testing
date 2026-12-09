import { step, createQuestion } from './dialogMachine.js';

/**
 * The impure half of the dialog: loads due questions, runs the pure machine,
 * and performs whatever it says to do.
 *
 * All policy lives in dialogMachine.js. If you are tempted to add an `if` here
 * about WHEN to re-ask or WHO may answer, it belongs there — that separation is
 * what keeps the rules testable with a fake clock and no sockets.
 */
export function createDialogRunner({
  store, whisperer, applyWrite, surface = async () => {}, now = () => Date.now(),
}) {
  async function perform(actions) {
    for (const a of actions) {
      if (a.type === 'SURFACE') {
        // Solo operator: nobody else to whisper to, so the dropped thread is
        // raised on screen. Going quiet is never an option.
        await surface(a);
      } else if (a.type === 'WHISPER') {
        await whisperer.whisper({
          staffId: a.to, lineId: a.lineId, params: a.params, priority: 'routine',
          replyWindowSec: a.replyWindowSec,
        });
      } else if (a.type === 'ESCALATE') {
        // Urgent: a question nobody answered is exactly the thing a head chef
        // needs to hear over whatever else is going on.
        await whisperer.whisper({
          staffId: a.to, lineId: a.lineId, params: a.params, priority: 'urgent',
        });
      } else if (a.type === 'WRITE') {
        await applyWrite(a);
      }
      // SCHEDULE needs nothing here — nextAskAt is persisted on the state and
      // tick() re-reads it.
    }
  }

  async function ask(params) {
    // restaurantId is not part of the machine's state (the machine is
    // tenant-blind) but OpenQuestion requires it, so it rides alongside.
    const q = {
      ...createQuestion({ ...params, firstAskAt: params.firstAskAt ?? now() }),
      restaurantId: params.restaurantId,
    };
    await store.create(q);
    return q;
  }

  async function tick() {
    const due = await store.findDue(now());
    for (const q of due) {
      const { state, actions } = step(q, { type: 'ASK_DUE' }, now());
      await store.save(state);
      await perform(actions);
    }
  }

  async function onReply({ from, intent, woken = false }) {
    const q = await store.findOpenFor(from);
    if (!q) return null; // ambient speech with no open question never writes
    const { state, actions } = step(q, { type: 'REPLY', from, intent, woken }, now());
    await store.save(state);
    await perform(actions);
    return state;
  }

  async function onSessionLost(staffId) {
    const q = await store.findOpenFor(staffId);
    if (!q) return null;
    const { state, actions } = step(q, { type: 'SESSION_LOST' }, now());
    await store.save(state);
    await perform(actions);
    return state;
  }

  return { ask, tick, onReply, onSessionLost };
}
