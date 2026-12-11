import { guestWindowFor } from '../services/voice/guest/guestWindow.js';
import { detectWake } from '../services/voice/wakeWord.js';
import { project } from '../services/voice/draft/draftTurn.js';
import { randomUUID } from 'node:crypto';
import { parseTurnRequest, buildTurnResponse } from '../services/voice/turnContract.js';
import { routeUtterance } from '../services/voice/voiceRouter.js';
import { surfaceForRole } from '../services/voice/surfaceForRole.js';
import { normalizeRestaurantSpeech } from '../services/voice/speechNormalize.js';

const ORDER_ENDED = new Set(['draft_punched', 'draft_already_punched', 'draft_cancelled']);

/**
 * POS floor voice, server-draft edition (F3, #172; contract C1).
 *
 * The device sends what was said. This decides and applies it — routed with the
 * same floor grammar as `/pos/voice/utterance`, judged by the same C9 scope gate,
 * applied to the draft held in Mongo — and answers with the lines to speak back.
 * `/pos/voice/utterance` is left exactly as it is: the screen-on Fast POS flow
 * still depends on it returning an action for the client to apply.
 *
 * Every dependency is injected; the composition root is posVoiceTurn.instance.js.
 */
export function makePosVoiceTurnController({
  getStt,
  loadRestaurant,
  draftTurn,
  draftStore = null,
  turnLog,
  speak,
  scopeGate = null,
  dialogReply = null,
  askAnswerer = null,
  logMiss = null,
  tableTab = null,
  newTurnId = randomUUID,
}) {
  const fail = (res, err) => res.status(err.status).json({ error: err.message, code: err.code });

  async function runTurn(req, { deviceId, audio, transcript: heard, turnId, asleep = false, restaurant = null }) {
    const restaurantId = req.params.restaurantId;
    let transcript = heard;
    if (transcript === null) {
      const stt = getStt();
      if (!stt) throw Object.assign(new Error('Voice not configured (SARVAM_API_KEY missing)'), { status: 503, code: 'C1_STT_UNAVAILABLE' });
      ({ transcript } = await stt.transcribe(audio, { filename: 'turn.wav', contentType: 'audio/wav' }));
      transcript = String(transcript || '').trim();
    }

    // #267: what goes back is what was heard; what gets routed has the restaurant
    // vocabulary put back in one spelling ("tablet four" → "table 4").
    const heardRaw = transcript;
    const answer = async (say, draft = null) =>
      buildTurnResponse({ turnId, transcript: heardRaw || null, speak: await speak(say), draft });

    if (!transcript) return answer([{ lineId: 'ack_not_understood' }]);
    transcript = normalizeRestaurantSpeech(transcript);
    if (!transcript) return answer([{ lineId: 'ack_not_understood' }]);

    // C3: the speaker's role picks the grammar.
    const surface = surfaceForRole(req.user?.role, { fallback: 'floor' });

    // An answer to a question Chotu asked THIS person goes to the dialog spine
    // first, same as on the utterance route — otherwise "ho gaya" would land on
    // the draft as a dish.
    if (dialogReply) {
      const answered = await dialogReply({ restaurantId, staffId: req.user?.id, transcript }).catch(() => null);
      if (answered) return answer([{ lineId: 'ack_ok' }]);
    }

    // A mic that hears everything: only speech addressed to Chotu gets applied, and a
    // bare "chotu" has nothing to apply. The response's transcript stays whole so the
    // client can open its attention window from it.
    let said = transcript;
    if (asleep) {
      const { wake, rest } = detectWake(transcript);
      if (!wake || !rest) return answer([]);
      said = rest;
    }

    const route = routeUtterance(said, { surface });

    // C9 before anything is applied: a turn outside what the app shows this
    // person is refused, spoken, and audited — the draft is never touched.
    if (scopeGate) {
      const gated = await scopeGate.check(req, { transcript: said, route });
      if (gated.refusal) return answer([{ lineId: 'floor_scope_refusal', params: gated.refusal.decision }]);
      // A permitted question is answered and never reaches the draft: "aaj kitna sale
      // hua" parses as a dish, and the draft would hear it as one.
      if (gated.ask) {
        const text = askAnswerer
          ? await askAnswerer.answer({ restaurantId, ask: gated.ask, transcript }).catch(() => null)
          : null;
        return answer([{ lineId: 'chotu_answer', params: { text: text || 'Iska jawab abhi mere paas nahi hai.' } }]);
      }
    }

    // #267: "table 4 ka total kitna hai" is read off that table, and "total kitna hua"
    // with no order on the go is about the floor — answered, not "pehle table boliye".
    if (tableTab && route.kind === 'command' && (route.intent === 'query_total' || route.intent === 'query_order')) {
      const want = route.intent === 'query_total' ? 'total' : 'order';
      let text = null;
      if (route.table != null) {
        text = await tableTab.forTable(restaurantId, route.table, want).catch(() => null);
      } else if (draftStore) {
        const [held] = await draftStore.forStaff(restaurantId, req.user?.id).catch(() => [null]);
        if (!held) text = await tableTab.floor(restaurantId).catch(() => null);
      }
      if (text) return answer([{ lineId: 'chotu_answer', params: { text } }]);
    }

    const out = await draftTurn.apply({
      restaurantId, deviceId, staffId: req.user?.id, surface, route, ctx: req,
    });
    if (logMiss) {
      for (const m of out.misses) {
        await logMiss(restaurantId, { surface, transcript: said, ...m }).catch(() => {});
      }
    }
    const response = await answer(out.say, out.draft);
    // F6 (#176): the table actually opened → the phone opens its guest window, unless
    // the same sentence also ended the order ("table 4 pe poora order cancel karo").
    const opened = out.say.find((l) => l.lineId === 'draft_table_opened');
    const ended = out.say.some((l) => ORDER_ENDED.has(l.lineId));
    const guestWindow = opened && !ended
      ? guestWindowFor({ enabled: restaurant?.flags?.posVoiceGuestAssist === true, table: opened.params?.tableNumber })
      : null;
    if (guestWindow) response.guestWindow = guestWindow;
    // Said outright, and judged from what was decided, not from the lines sent: with TTS
    // down "order cancel kar diya" goes out as a generic ack, and a phone reading the
    // line ids would keep listening to the guests.
    if (ended || (opened && !guestWindow)) response.guestWindowClosed = true;
    return response;
  }

  async function postTurn(req, res, next) {
    try {
      if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const restaurant = await loadRestaurant(req.params.restaurantId);
      // The utterance route stays the default; this one exists only where the
      // store has been switched over, so the launch can fall back without a deploy.
      if (restaurant?.flags?.posVoiceServerDraft !== true) {
        return res.status(403).json({ error: 'Server draft is not enabled for this store', code: 'C1_FLAG_OFF' });
      }
      if (restaurant?.settings?.fastPos?.voiceEnabled === false) {
        return res.status(403).json({ error: 'Voice disabled', code: 'C1_VOICE_DISABLED' });
      }

      let parsed;
      try {
        parsed = parseTurnRequest(req);
      } catch (err) {
        if (err.status && err.code) return fail(res, err);
        throw err;
      }

      const { deviceId, clientTurnId } = parsed;
      const turnId = clientTurnId || newTurnId();
      const rid = req.params.restaurantId;

      if (clientTurnId) {
        const claim = await turnLog.begin(rid, deviceId, clientTurnId);
        // A retry of a turn already answered: same answer, nothing applied twice.
        if (claim.state === 'replay') return res.json(claim.response);
        if (claim.state === 'in_flight') {
          return res.status(409).json({ error: 'This turn is still being applied; retry shortly', code: 'C1_TURN_IN_FLIGHT' });
        }
      }

      let response;
      try {
        response = await runTurn(req, { ...parsed, turnId, restaurant });
      } catch (err) {
        // Nothing to replay: let a retry with the same id run fresh. Safe even if
        // a punch got through before the throw — the draft is then no longer
        // open, so the retried punch is answered "already punched".
        if (clientTurnId) await turnLog.drop(rid, deviceId, clientTurnId).catch(() => {});
        if (err.status && err.code) return fail(res, err);
        throw err;
      }
      if (clientTurnId) {
        // Speech not addressed to Chotu goes back to the mic that sent it and no further:
        // it is other people's conversation, and it must not sit in the turn log.
        if (parsed.asleep && !response.speak.length) await turnLog.drop(rid, deviceId, clientTurnId).catch(() => {});
        else await turnLog.finish(rid, deviceId, clientTurnId, response);
      }
      res.json(response);
    } catch (err) { next(err); }
  }

  /**
   * What this person has on the go, for a screen to show. Reads only: looking at a
   * draft from a second device must not move it there. It moves when they speak.
   */
  async function getDraft(req, res, next) {
    try {
      if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const restaurant = await loadRestaurant(req.params.restaurantId);
      if (restaurant?.flags?.posVoiceServerDraft !== true) {
        return res.status(403).json({ error: 'Server draft is not enabled for this store', code: 'C1_FLAG_OFF' });
      }
      const [draft] = await draftStore.forStaff(req.params.restaurantId, req.user?.id);
      res.json({ draft: project(draft) });
    } catch (err) { next(err); }
  }

  return { postTurn, getDraft };
}
