import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildMenuIndex } from '../services/voice/menuIndex.js';
import { intentToAction } from '../services/voice/intentToAction.js';

/**
 * POS floor voice. STT → deterministic route (surface:'floor') → menu resolution →
 * action descriptor. The CLIENT applies the action via the existing cart/punch handlers.
 * Misses/ambiguities are logged for the per-restaurant learning loop. TTS-out is NOT
 * here — it reuses the Sling floor bubble's speakLine (POST /floor/voice/speak).
 */
export function makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss, llm = null }) {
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
        } else if (route.intent === 'query_variants') {
          const r = index.resolve(route.itemPhrase || '');
          if (r.itemId) {
            const item = menu.find((m) => String(m._id) === String(r.itemId));
            const labels = (item?.priceVariants || []).map((v) => v.label).filter(Boolean);
            action = { action: 'speak_variants', name: r.name, labels };
          } else if (r.ambiguous) {
            action = { action: 'clarify', reason: 'ambiguous_item', candidates: r.candidates || [], phrase: route.itemPhrase || '' };
          } else {
            action = { action: 'clarify', reason: 'unresolved_item', phrase: route.itemPhrase || '' };
          }
        } else if (route.intent === 'add_multi') {
          // Compound order — resolve each segment independently.
          const lines = (route.items || []).map((it) => {
            const r = index.resolve(it.itemPhrase);
            if (r.itemId) return { itemId: r.itemId, qty: it.qty || 1, name: r.name, ...(r.variantHint ? { variantHint: r.variantHint } : {}) };
            return { clarify: true, phrase: it.itemPhrase, candidates: r.candidates || [] };
          });
          action = { action: 'add_multi', lines };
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

      // Bare acknowledgements ("Haan.") are conversation noise, not vocabulary misses.
      const FILLER_ONLY = /^\s*(haan|ha|haanji|ok|okay|yes|hmm+|theek(\s+hai)?)\s*[.!]?\s*$/i;
      if (action.action === 'clarify' && !FILLER_ONLY.test(transcript)) {
        await logMiss(req.params.restaurantId, {
          transcript,
          itemPhrase: action.phrase || route.itemPhrase || '',
          outcome: action.reason === 'ambiguous_item' ? 'ambiguous' : 'miss',
          candidates: action.candidates || [],
        }).catch(() => {});
      }
      if (action.action === 'add_multi') {
        for (const ln of action.lines.filter((l) => l.clarify)) {
          await logMiss(req.params.restaurantId, { transcript, itemPhrase: ln.phrase || '', outcome: 'miss', candidates: ln.candidates || [] }).catch(() => {});
        }
      }

      // LLM long-tail fallback — only when the free deterministic tier missed, and
      // always validated against real itemIds (misses stay logged above regardless).
      const detMissed =
        route.kind === 'unknown' ||
        (action.action === 'clarify' && action.reason !== 'ambiguous_item' &&
          (route.intent === 'add_item' || route.intent === 'remove_item')) ||
        (action.action === 'add_multi' && action.lines.every((l) => l.clarify));
      if (detMissed && llm) {
        const menu = await loadMenu(req.params.restaurantId);
        const parsed = await llm.parse(transcript, menu);
        if (parsed) {
          action = parsed.intent === 'remove'
            ? { action: 'remove_line', itemId: parsed.lines[0].itemId, qty: parsed.lines[0].qty, resolvedName: parsed.lines[0].name, via: 'llm' }
            : { action: 'add_multi', lines: parsed.lines, via: 'llm' };
        }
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
