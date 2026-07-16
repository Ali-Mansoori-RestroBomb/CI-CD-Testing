import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildMenuIndex } from '../services/voice/menuIndex.js';
import { intentToAction } from '../services/voice/intentToAction.js';

/**
 * POS floor voice. STT → deterministic route (surface:'floor') → menu resolution →
 * action descriptor. The CLIENT applies the action via the existing cart/punch handlers.
 * Misses/ambiguities are logged for the per-restaurant learning loop. TTS-out is NOT
 * here — it reuses the Sling floor bubble's speakLine (POST /floor/voice/speak).
 */
export function makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss }) {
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
      const settings = await loadVoiceSettings(req.params.restaurantId);
      if (settings && settings.enabled === false) return res.status(403).json({ error: 'Voice disabled' });
      const audio = req.body;
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });

      const { transcript } = await stt.transcribe(audio, { filename: 'utt.wav', contentType: 'audio/wav' });
      const route = routeUtterance(transcript, { surface: 'floor' });

      let action = { action: 'none', reason: 'unrecognized' };
      if (route.kind === 'command') {
        const menu = await loadMenu(req.params.restaurantId);
        const index = buildMenuIndex(menu);
        // Category index reuses the same resolver over category names ("Sizzlers",
        // "Cold Drinks") — exact/containment/phonetic/fuzzy for free.
        const catNames = [...new Set(menu.map((m) => m.category).filter(Boolean))];
        const catIndex = buildMenuIndex(catNames.map((c) => ({ _id: c, name: c })));
        const speakCategory = (catName) => ({
          action: 'speak_category',
          category: catName,
          items: menu.filter((m) => m.category === catName).map((m) => m.name).slice(0, 10),
        });

        if (route.intent === 'query_category') {
          const cat = catIndex.resolve(route.itemPhrase || '');
          action = cat.itemId
            ? speakCategory(cat.name)
            : { action: 'clarify', reason: 'unresolved_category', phrase: route.itemPhrase || '' };
        } else {
          const needsItem = (route.intent === 'add_item' || route.intent === 'remove_item') && route.itemPhrase;
          const resolved = needsItem ? index.resolve(route.itemPhrase) : undefined;
          action = intentToAction(route.intent, { qty: route.qty, resolved, itemPhrase: route.itemPhrase });
          if (resolved) {
            action.resolvedName = resolved.name; // for TTS read-back / cart label
            if (resolved.variantHint) action.variantHint = resolved.variantHint; // "omelette half"
          }
          // A bare category name spoken as an add ("cold drinks") → answer the category.
          // Only rescues a TRUE miss — an ambiguous item already has the right candidates
          // ("coffee" must clarify Cold vs Filter, not answer the Hot Coffee category).
          if (action.action === 'clarify' && action.reason === 'unresolved_item' && route.intent === 'add_item') {
            const cat = catIndex.resolve(route.itemPhrase || '');
            if (cat.itemId) action = speakCategory(cat.name);
          }
        }
      }

      if (action.action === 'clarify') {
        await logMiss(req.params.restaurantId, {
          transcript,
          itemPhrase: action.phrase || route.itemPhrase || '',
          outcome: action.reason === 'ambiguous_item' ? 'ambiguous' : 'miss',
          candidates: action.candidates || [],
        }).catch(() => {});
      }

      // "Sling, <question>" already routes to kind:'question' — forward the text so the
      // client hands it to the SAME brain ask flow that powers the floor bubble.
      res.json({ transcript, kind: route.kind, action, question: route.kind === 'question' ? route.question : undefined });
    } catch (err) { next(err); }
  }

  async function postCorrection(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const { transcript = '', itemPhrase = '', chosenItemId } = req.body || {};
      await logMiss(req.params.restaurantId, { transcript, itemPhrase, outcome: 'corrected', chosenItemId }).catch(() => {});
      res.json({ ok: true });
    } catch (err) { next(err); }
  }

  return { postUtterance, postCorrection };
}
