import { routeUtterance } from '../services/voice/voiceRouter.js';
import { answerOrderStatus } from '../services/voice/orderStatusAnswer.js';
import { LINES } from '../services/voice/lines.js';
import { remainingSecFor } from '../services/voice/dialog/remaining.js';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import { buildMenuIndex } from '../services/voice/menuIndex.js';
import { intentToAction } from '../services/voice/intentToAction.js';
import { surfaceForRole } from '../services/voice/surfaceForRole.js';
import { guestWindowFor } from '../services/voice/guest/guestWindow.js';
import { decideIntent } from '../services/chotu/scope.js';
import { normalizeRestaurantSpeech } from '../services/voice/speechNormalize.js';
import { detectWake } from '../services/voice/wakeWord.js';

/**
 * POS floor voice. STT → deterministic route (surface from the speaker's role, C3) →
 * menu resolution → action descriptor. The CLIENT applies the action via the existing
 * cart/punch handlers. Misses/ambiguities are logged for the per-restaurant learning
 * loop. TTS-out is NOT here — it reuses the Sling floor bubble's speakLine (POST /floor/voice/speak).
 */
const NOT_HEARD = 'Theek se sunai nahi diya, ek baar phir boliye.';
// 16 kHz mono 16-bit WAV: ~0.6 s of audio plus the header.
const MIN_SPOKEN_WAV_BYTES = 44 + 16000 * 2 * 0.6;

/**
 * What to say when a dish could not be pinned down. Names the candidates when there
 * are some (a choice is one word to answer), and repeats what was heard when there are
 * none, so the captain can tell a mishearing from a dish that is not on the menu.
 */
export function clarifyText(action) {
  const names = [...new Set((action?.candidates || []).map((c) => c?.name).filter(Boolean))].slice(0, 3);
  if (names.length > 1) return `${names.join(' ya ')} — kaunsa?`;
  if (names.length === 1) return `Kya aapne ${names[0]} bola? Naam ek baar phir boliye.`;
  const phrase = String(action?.phrase || '').trim();
  if (action?.reason === 'unresolved_category' && phrase) return `${phrase} naam ki category nahi mili, phir se boliye.`;
  if (phrase) return `${phrase} menu mein nahi mila. Dish ka naam phir se boliye.`;
  return 'Samajh nahi aaya, ek baar phir boliye.';
}

export function makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss, llm = null, promoter = null, dialogReply = null, scopeGate = null, askAnswerer = null, tableTab = null }) {
  // C3: the speaker's role picks the grammar. The endpoint's own surface is only
  // the fallback for a role C3 does not name (a custom role).
  const speakerSurface = (req) => surfaceForRole(req.user?.role, { fallback: 'floor' });

  function assertTenant(req, res) {
    if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
      res.status(403).json({ error: 'Forbidden' });
      return false;
    }
    return true;
  }

  // The Brain's own routes are owner-or-manager: anyone else would get a 403 for
  // asking something they are allowed to know, so they hear this instead.
  const BRAIN_ROLES = new Set(['owner', 'manager']);
  async function answerPermittedAsk(req, transcript, ask) {
    const text = askAnswerer
      ? await askAnswerer.answer({ restaurantId: req.params.restaurantId, ask, transcript }).catch((err) => {
        console.error('[pos-voice] ask answer failed:', err.message);
        return null;
      })
      : null;
    if (text) return text;
    return BRAIN_ROLES.has(req.user?.role) ? null : 'Iska jawab abhi mere paas nahi hai.';
  }

  async function postUtterance(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const surface = speakerSurface(req);
      // The dashboard's global mic (no POS cart on screen) says so, so a cart question
      // gets a floor answer instead of "open a table first".
      const offPos = String(req.get?.('x-chotu-context') || '').toLowerCase() === 'off_pos';
      // #267: said over Chotu's own voice. Until the client has judged it, it may be
      // Chotu hearing himself, so nothing here may act on it unless it was addressed:
      // no answer to a pending question, no miss logged, no LLM call.
      const overChotu = String(req.get?.('x-chotu-barge-in') || '') === '1';
      const settings = await loadVoiceSettings(req.params.restaurantId);
      if (settings && settings.enabled === false) return res.status(403).json({ error: 'Voice disabled' });
      const audio = req.body;
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });

      const { transcript: rawTranscript } = await stt.transcribe(audio, { filename: 'utt.wav', contentType: 'audio/wav' });
      // #267: restaurant vocabulary in one spelling ("tablet four" → "table 4") before
      // anything routes it. The raw text is what goes back to the screen.
      const transcript = normalizeRestaurantSpeech(rawTranscript);

      // Nothing usable heard inside a conversation: say so, instead of going quiet and
      // leaving the captain wondering whether Chotu heard them.
      // A short blip (a clatter, a cough) is not worth a reply: only a clip long enough
      // to have been someone talking earns the "say again".
      if (!transcript) {
        const action = audio.length >= MIN_SPOKEN_WAV_BYTES
          ? { action: 'clarify', reason: 'not_heard', text: NOT_HEARD }
          : { action: 'none', reason: 'empty' };
        return res.json({ transcript: rawTranscript || '', kind: 'none', action });
      }

      // An answer to a question Chotu asked THIS person ("ready hai?" → "ho gaya")
      // goes to the dialog spine first. Without this the spine could ask but never
      // hear back: "ho gaya" reached the POS parser, found no command, and came
      // back as `clarify` while the question kept re-asking. The spine itself
      // checks it is the person asked and that the reply window is open.
      const addressed = detectWake(transcript).wake;
      const quiet = overChotu && !addressed;
      if (dialogReply && !quiet) {
        const answered = await dialogReply({
          restaurantId: req.params.restaurantId, staffId: req.user?.id, transcript,
        }).catch(() => null);
        if (answered) {
          return res.json({ transcript: rawTranscript, kind: 'dialog_reply', answered, action: { action: 'none', reason: 'answered' } });
        }
      }
      console.log('[REPEAT DEBUG] STT transcript:', transcript);
      const route = routeUtterance(transcript, { surface });

      // C9: ask scope.js before answering or acting. An ask or a command outside
      // what the app shows this person is refused with a spoken redirect, and
      // audited — the answer is never computed.
      let scope = null;
      let askAllowed = null;
      if (scopeGate) {
        const gated = await scopeGate.check(req, { transcript, route });
        scope = gated.scope;
        askAllowed = gated.ask || null;
        if (gated.refusal) {
          const text = gated.refusal.speak;
          return res.json({ transcript: rawTranscript, kind: 'refused', speak: text, action: { action: 'speak', text, reason: 'out_of_scope' } });
        }
      }
      const inScope = (intent) => !scope || decideIntent(scope, intent).allowed;

      // A permitted question gets an answer, not a dish on the cart. What this cannot
      // answer from the app's own numbers goes to the Brain for those who may ask it.
      if (askAllowed) {
        const text = await answerPermittedAsk(req, transcript, askAllowed);
        if (text) return res.json({ transcript: rawTranscript, kind: 'answer', speak: text, action: { action: 'speak', text, reason: 'ask' } });
        return res.json({ transcript: rawTranscript, kind: 'question', question: transcript, action: { action: 'none', reason: 'ask' } });
      }

      // "Table 4 ka order kahan hai" — answered here rather than dispatched as an
      // action, because it changes nothing. Saves the captain the walk to the pass,
      // which is the single most repeated wasted trip in service.
      if (route.kind === 'order_status') {
        const spoken = await answerTableStatus(req.params.restaurantId, route.tableNumber);
        return res.json({ transcript: rawTranscript, kind: 'order_status', speak: spoken, action: { action: 'speak', text: spoken, reason: 'order_status' } });
      }

      let menu = null; let index = null; let catIndex = null;
      const ensureMenu = async () => {
        if (menu) return;
        menu = await loadMenu(req.params.restaurantId);
        index = buildMenuIndex(menu);
        // Category index reuses the same resolver over category names ("Sizzlers",
        // "Cold Drinks") — exact/containment/phonetic/fuzzy for free.
        const catNames = [...new Set(menu.map((m) => m.category).filter(Boolean))];
        catIndex = buildMenuIndex(catNames.map((c) => ({ _id: c, name: c })));
      };
      const speakCategory = (catName) => ({
        action: 'speak_category',
        category: catName,
        items: menu.filter((m) => m.category === catName).map((m) => m.name).slice(0, 10),
      });

      // Map ONE routed utterance to an action (also used for the last-sentence retry).
      const resolveRoute = async (r) => {
        if (r.kind !== 'command') return { action: 'none', reason: 'unrecognized' };
        // A retried sentence or a "table 4 pe …" follow-on is a fresh intent: same gate.
        if (!inScope(r.intent)) return { action: 'none', reason: 'out_of_scope' };
        await ensureMenu();
        if (r.intent === 'query_category') {
          const cat = catIndex.resolve(r.itemPhrase || '');
          return cat.itemId
            ? speakCategory(cat.name)
            : { action: 'clarify', reason: 'unresolved_category', phrase: r.itemPhrase || '' };
        }
        if (r.intent === 'query_variants') {
          const res = index.resolve(r.itemPhrase || '');
          if (res.itemId) {
            const item = menu.find((m) => String(m._id) === String(res.itemId));
            const labels = (item?.priceVariants || []).map((v) => v.label).filter(Boolean);
            return { action: 'speak_variants', name: res.name, labels };
          }
          if (res.ambiguous) return { action: 'clarify', reason: 'ambiguous_item', candidates: res.candidates || [], phrase: r.itemPhrase || '' };
          return { action: 'clarify', reason: 'unresolved_item', phrase: r.itemPhrase || '' };
        }
        if (r.intent === 'add_multi') {
          // Compound order — resolve each segment independently.
          const lines = (r.items || []).map((it) => {
            const res = index.resolve(it.itemPhrase);
            if (res.itemId) return { itemId: res.itemId, qty: it.qty || 1, name: res.name, ...(res.variantHint ? { variantHint: res.variantHint } : {}) };
            return { clarify: true, phrase: it.itemPhrase, candidates: res.candidates || [] };
          });
          return { action: 'add_multi', lines };
        }
        // "table 4 pe do cappuccino add kar do" — open the table AND carry the order
        // as a nested `then` action; the client dispatches it once the screen mounts.
        if (r.intent === 'open_table' && r.thenText) {
  const then = await resolveRoute(routeUtterance(r.thenText, { surface }));
  const act = { action: 'open_table', table: r.table };

  if (then.action && then.action !== 'none') {
    const requestsPunch =
      /\b(punch|puncho|submit order|place order)\b/i.test(r.thenText);

    act.then = {
      ...then,
      ...(requestsPunch && then.action === 'add_line'
        ? { punchAfterAdd: true }
        : {}),
    };
  }

  return act;
}
        // #267: a read of a table's bill is answered from the table itself, not
        // redirected to a screen. Without a table, a screen that holds a cart
        // answers from it; off the POS there is no cart, so the floor is the answer.
        if ((r.intent === 'query_total' || r.intent === 'query_order') && tableTab) {
          const want = r.intent === 'query_total' ? 'total' : 'order';
          const text = r.table != null
            ? await tableTab.forTable(req.params.restaurantId, r.table, want).catch(() => null)
            : offPos ? await tableTab.floor(req.params.restaurantId).catch(() => null) : null;
          if (text) return { action: 'speak', text, reason: 'table_read' };
        }
        const needsItem = (r.intent === 'add_item' || r.intent === 'remove_item' || r.intent === 'set_quantity') && r.itemPhrase;
        const resolved = needsItem ? index.resolve(r.itemPhrase) : undefined;
        const act = intentToAction(r.intent, { qty: r.qty, resolved, itemPhrase: r.itemPhrase, table: r.table, name: r.name, phone: r.phone, method: r.method, target: r.target, note: r.note });
        if (resolved) {
          act.resolvedName = resolved.name; // for TTS read-back / cart label
          if (resolved.variantHint) act.variantHint = resolved.variantHint; // "omelette half"
        }
        // A bare category name spoken as an add ("cold drinks") → answer the category.
        // Only rescues a TRUE miss — an ambiguous item already has the right candidates.
        if (act.action === 'clarify' && act.reason === 'unresolved_item' && r.intent === 'add_item') {
          const cat = catIndex.resolve(r.itemPhrase || '');
          if (cat.itemId) return speakCategory(cat.name);
        }
        return act;
      };

      let action = await resolveRoute(route);

      // People chat, then command ("…gujarati chatter. Do Americano add karo.") — when
      // the WHOLE utterance misses, retry just the last sentence.
      const missed = (a) =>
        a.action === 'none' ||
        (a.action === 'clarify' && a.reason === 'unresolved_item') ||
        (a.action === 'add_multi' && a.lines.every((l) => l.clarify));
      if (missed(action)) {
        const sentences = String(transcript).split(/[.!?]/).map((x) => x.trim()).filter(Boolean);
        if (sentences.length > 1) {
          const retry = await resolveRoute(routeUtterance(sentences[sentences.length - 1], { surface }));
          if (!missed(retry)) action = retry;
        }
      }

      // Bare acknowledgements ("Haan.") are conversation noise, not vocabulary misses.
      const FILLER_ONLY = /^\s*(haan|haa|ha|han|haanji|ok|okay|yes|hmm+|pakka|theek(\s+hai)?)\s*[.!]?\s*$/i;
      if (action.action === 'clarify' && !FILLER_ONLY.test(transcript) && !quiet) {
        await logMiss(req.params.restaurantId, {
          surface,
          transcript,
          itemPhrase: action.phrase || route.itemPhrase || '',
          outcome: action.reason === 'ambiguous_item' ? 'ambiguous' : 'miss',
          candidates: action.candidates || [],
        }).catch(() => {});
      }
      if (action.action === 'add_multi' && !quiet) {
        for (const ln of action.lines.filter((l) => l.clarify)) {
          await logMiss(req.params.restaurantId, { surface, transcript, itemPhrase: ln.phrase || '', outcome: 'miss', candidates: ln.candidates || [] }).catch(() => {});
        }
      }

      // LLM long-tail fallback — only when the free deterministic tier missed, and
      // always validated against real itemIds (misses stay logged above regardless).
      const detMissed =
        route.kind === 'unknown' ||
        (action.action === 'clarify' && action.reason !== 'ambiguous_item' &&
          (route.intent === 'add_item' || route.intent === 'remove_item')) ||
        (action.action === 'add_multi' && action.lines.every((l) => l.clarify));
      // The LLM is handed only in-scope tools: it can only add/remove lines, so it
      // runs only for someone who may punch.
      if (detMissed && llm && inScope('add_item') && !quiet) {
        await ensureMenu();
        const parsed = await llm.parse(transcript, menu);
        if (parsed) {
          action = parsed.intent === 'remove'
            ? { action: 'remove_line', itemId: parsed.lines[0].itemId, qty: parsed.lines[0].qty, resolvedName: parsed.lines[0].name, via: 'llm' }
            : { action: 'add_multi', lines: parsed.lines, via: 'llm' };
          // Feed the learning loop: a single-line rescue pairs the spoken phrase with
          // the item — after `threshold` repeats it becomes a permanent store alias
          // and the free tier owns it (no more LLM calls for this phrase).
          if (parsed.lines.length === 1 && route.itemPhrase) {
            const phrase = promoter ? promoter.norm(route.itemPhrase) : route.itemPhrase;
            await logMiss(req.params.restaurantId, {
              surface,
              transcript, itemPhrase: phrase, outcome: 'corrected', chosenItemId: parsed.lines[0].itemId,
            }).catch(() => {});
            if (promoter) await promoter.maybePromote(req.params.restaurantId, parsed.lines[0].itemId, phrase).catch(() => {});
          }
        }
      }

      // #267: every clarify carries the line to say, so no screen is left to make one up
      // (one said just "?" when there were no candidates).
      if (action?.action === 'clarify' && !action.text) action = { ...action, text: clarifyText(action) };

      // "Sling, <question>" already routes to kind:'question' — forward the text so the
      // client hands it to the SAME brain ask flow that powers the floor bubble.
      // F6 (#176): opening a table opens the guest-listening window on the phone.
      const guestWindow = action?.action === 'open_table'
        ? guestWindowFor({ enabled: settings?.guestAssist === true, table: action.table })
        : null;
      res.json({
        transcript: rawTranscript, kind: route.kind, action,
        question: route.kind === 'question' ? route.question : undefined,
        ...(guestWindow ? { guestWindow } : {}),
      });
    } catch (err) { next(err); }
  }

  async function postCorrection(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const surface = speakerSurface(req);
      const { transcript = '', itemPhrase = '', chosenItemId } = req.body || {};
      // Derive a clean phrase when the client didn't send one (variant-picker/suggestion
      // corrections pass the raw transcript) — the parsed itemPhrase is the alias seed.
      let phrase = itemPhrase;
      if (!phrase && transcript) {
        const r = routeUtterance(transcript, { surface });
        phrase = r.itemPhrase || '';
      }
      if (promoter && phrase) phrase = promoter.norm(phrase);
      await logMiss(req.params.restaurantId, { surface, transcript, itemPhrase: phrase, outcome: 'corrected', chosenItemId }).catch(() => {});
      let promoted = null;
      if (promoter && phrase && chosenItemId) {
        promoted = await promoter.maybePromote(req.params.restaurantId, chosenItemId, phrase).catch(() => null);
      }
      res.json({ ok: true, promoted });
    } catch (err) { next(err); }
  }

  return { postUtterance, postCorrection };
}


/**
 * Turn "which table" into a sentence Chotu can say.
 *
 * Reads the live order rather than a cached plan, because the captain is asking
 * precisely because they do not trust what the screen said a minute ago.
 */
export async function answerTableStatus(restaurantId, tableNumber) {
  const order = await Order.findOne({
    restaurantId,
    tableNumber,
    status: { $in: ['received', 'preparing', 'ready'] },
  }).sort({ createdAt: -1 }).select('items status tableNumber createdAt').lean();

  if (!order) return 'Us table ka koi order nahi hai.';

  const first = order.items?.[0];
  const item = first?.menuItemId
    ? await MenuItem.findById(first.menuItemId).select('prepTime').lean()
    : null;
  const queueAhead = await Order.countDocuments({
    restaurantId, status: { $in: ['received', 'preparing'] }, _id: { $ne: order._id },
  });
  const elapsedSec = Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 1000);
  const total = remainingSecFor({ prepTimeMin: item?.prepTime ?? null, queueAhead });

  const { lineId, params } = answerOrderStatus({
    order: { items: order.items, status: order.status, tableNumber: order.tableNumber },
    remainingSec: Math.max(0, total - elapsedSec),
  });
  return LINES[lineId].text(params);
}
