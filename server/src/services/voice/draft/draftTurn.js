import { randomUUID } from 'node:crypto';
import { routeUtterance } from '../voiceRouter.js';
import { buildMenuIndex } from '../menuIndex.js';
import { spokenDishName } from '../lines.js';

/**
 * One turn of the server-side order draft (F3, #172): a routed utterance in,
 * the draft changed, the lines Chotu should say back out.
 *
 * This is the half of the pocket case that decides things. It holds no Express
 * and no Mongo — the store, the menu, the table lookup and the punch are all
 * passed in — so every sentence a captain can say is testable from node.
 *
 * The draft is the captain's notepad, not the order: nothing reaches the kitchen
 * until `punch`, and punch goes through the existing manual-order path.
 *
 * Spec: docs/superpowers/specs/2026-10-15-chotu-f3-server-draft.md
 *
 * @param {{
 *   store: object,
 *   loadMenu: (restaurantId) => Promise<object[]>,
 *   findTable: (restaurantId, tableNumber) => Promise<{ _id, tableNumber, isAc? }|null>,
 *   punch: (args: { draft: object, ctx: any }) => Promise<{ ok: true, orderId, orderNumber } | { ok: false, error: string }>,
 *   newLineId?: () => string,
 * }} deps
 */
const CANCEL_ANSWER_MS = 30 * 1000;
const cancelPending = (draft) => draft.cancelAskedAt && Date.now() - new Date(draft.cancelAskedAt).getTime() < CANCEL_ANSWER_MS;
const YES_REPLY = /\b(haan|ha|haa|han|haanji|hanji|ji|ok|okay|yes|pakka|theek|thik|sahi|done|bilkul|chalega)\b/;
const NO_REPLY = /\b(nahi|nahin|nai|no|mat)\b|^na\b/;

// These end an order for good, so they are only ever heard from the device holding it.
const FINAL_INTENTS = new Set(['punch', 'cancel_order']);

export function makeDraftTurn({ store, loadMenu, findTable, punch, newLineId = randomUUID }) {
  /**
   * The draft follows the person: start on the phone, carry on from the tablet (#264
   * bug 1). But floor logins are often shared, so "the same account" may be a second
   * captain, and it must never cost the first one their order:
   *  - saying the table's number picks up that table's draft;
   *  - with exactly one draft open, other speech carries on with it, and is told which
   *    table it landed on;
   *  - punch and cancel never move a draft: those happen on a device holding it;
   *  - opening another table, or several drafts open, moves nothing and guesses nothing.
   */
  async function followPerson(restaurantId, deviceId, staffId, route, say) {
    if (route.kind !== 'command' || FINAL_INTENTS.has(route.intent)) return null;
    const theirs = await store.forStaff(restaurantId, staffId);
    if (route.intent === 'open_table') {
      const same = theirs.find((d) => Number(d.tableNumber) === Number(route.table));
      return same ? store.adopt(same, deviceId) : null;
    }
    if (theirs.length !== 1) return null;
    const moved = await store.adopt(theirs[0], deviceId);
    if (moved) say.push({ lineId: 'draft_table_moved', params: { tableNumber: moved.tableNumber } });
    return moved;
  }

  async function apply({ restaurantId, deviceId, staffId, surface = 'floor', route, ctx }) {
    const say = [];
    const misses = [];
    let draft = await store.active(restaurantId, deviceId);
    if (!draft && staffId) draft = await followPerson(restaurantId, deviceId, String(staffId), route, say);

    let menu = null;
    let index = null;
    const ensureMenu = async () => {
      if (index) return;
      menu = await loadMenu(restaurantId);
      index = buildMenuIndex(menu);
    };
    const menuItem = (id) => menu.find((m) => String(m._id) === String(id));

    /** Resolve a spoken dish to one menu item + size, or say why not. */
    async function resolveDish(phrase, qty) {
      await ensureMenu();
      const res = index.resolve(phrase || '');
      if (!res.itemId) {
        if (res.ambiguous && res.candidates?.length) {
          misses.push({ itemPhrase: phrase || '', outcome: 'ambiguous', candidates: res.candidates });
          say.push({ lineId: 'draft_which_item', params: { candidates: candidateNames(res.candidates) } });
        } else {
          misses.push({ itemPhrase: phrase || '', outcome: 'miss', candidates: res.candidates || [] });
          say.push({ lineId: 'ack_not_understood' });
        }
        return null;
      }
      const item = menuItem(res.itemId);
      if (!item) { say.push({ lineId: 'ack_not_understood' }); return null; }
      // The punch would silently drop an unavailable dish (orderItems.service skips
      // it), so the captain would hear "likh liya" for food that never reaches the
      // kitchen. Say so now instead.
      if (item.isAvailable === false) {
        say.push({ lineId: 'draft_unavailable', params: { name: item.name } });
        return null;
      }
      const variant = pickVariant(item, res.variantHint, draft);
      if (variant === ASK) {
        say.push({ lineId: 'draft_which_variant', params: { name: item.name, labels: variantLabels(item) } });
        return null;
      }
      return {
        menuItemId: String(item._id),
        name: item.name,
        qty: Math.max(1, Math.min(99, Number(qty) || 1)),
        ...(variant ? { variantKey: variant.key, variantLabel: variant.label } : {}),
      };
    }

    const needDraft = () => {
      if (draft) return true;
      say.push({ lineId: 'draft_no_table' });
      return false;
    };

    const save = async (lines) => { draft = await store.saveLines(draft, lines); };

    const findLine = async (phrase) => {
      if (!phrase) return draft.lines[draft.lines.length - 1] || null;
      await ensureMenu();
      const res = index.resolve(phrase);
      if (!res.itemId) return null;
      // Most recent line of that dish: the one the captain just heard acked.
      return [...draft.lines].reverse().find((l) => String(l.menuItemId) === String(res.itemId)) || null;
    };
    const spokenName = async (phrase) => {
      await ensureMenu();
      return index.resolve(phrase || '').name || phrase || '';
    };

    /** `at` = where in `say` the ack goes: before any "kaunsa?" this same turn raised. */
    async function addDishes(dishes, at) {
      const lines = draft.lines.map((l) => ({ ...l }));
      const added = [];
      for (const d of dishes) {
        // Same dish, same size, no note → one line with a bigger count, which is
        // what the kitchen ticket would show anyway.
        const same = lines.find((l) => l.menuItemId === d.menuItemId && (l.variantKey || null) === (d.variantKey || null) && !l.note);
        if (same) same.qty = Math.min(99, same.qty + d.qty);
        else lines.push({ lineId: newLineId(), ...d });
        added.push({ name: spokenDishName(d.name, d.variantLabel), qty: d.qty });
      }
      if (!added.length) return;
      await save(lines);
      // The tail rotates on every save, not on the line count: a dish that merges
      // into an existing line leaves the count alone, and the captain would hear
      // the same tail twice in a row. rev 1 = the first add = product's wording.
      say.splice(at, 0, { lineId: 'draft_line_added', params: { items: added, tail: (draft.rev || 1) - 1 } });
    }

    const cancelDraft = async () => {
      await store.abandon(draft);
      draft = null;
      say.push({ lineId: 'draft_cancelled' });
    };

    async function handle(r) {
      // The turn straight after "poora order cancel karun?" answers it. Anything else
      // moves on, so a stray yes later cannot cancel the order.
      if (draft && cancelPending(draft)) {
        const saidAgain = r.intent === 'cancel_order' || (r.intent === 'remove_item' && r.target === 'last');
        const saidYes = r.kind === 'reply' && YES_REPLY.test(r.text) && !NO_REPLY.test(r.text);
        if (saidAgain || saidYes) { await cancelDraft(); return; }
        draft = await store.setCancelAsked(draft, null);
        if (r.kind === 'reply') { say.push({ lineId: 'draft_cancel_kept', params: { tableNumber: draft.tableNumber } }); return; }
      }
      if (r.kind !== 'command') { say.push({ lineId: 'ack_not_understood' }); return; }

      switch (r.intent) {
        case 'open_table': {
          const table = await findTable(restaurantId, r.table);
          if (!table) { say.push({ lineId: 'draft_unknown_table', params: { tableNumber: r.table } }); return; }
          const sameTable = draft && String(draft.tableId) === String(table._id);
          if (!sameTable) {
            // A half-taken order for another table is never dropped silently —
            // that is a lost order, found out when the guests ask for their food.
            if (draft?.lines?.length) {
              say.push({ lineId: 'draft_pending_other_table', params: { tableNumber: draft.tableNumber } });
              return;
            }
            draft = await store.open({ restaurantId, deviceId, staffId, table, replacing: draft });
          }
          say.push({ lineId: 'draft_table_opened', params: { tableNumber: draft.tableNumber } });
          // "table 4 pe do naan add kar do" — the rest of the sentence is the order.
          if (r.thenText) await handle(routeUtterance(r.thenText, { surface }));
          return;
        }

        case 'add_item': {
          if (!needDraft()) return;
          const at = say.length;
          const dish = await resolveDish(r.itemPhrase, r.qty);
          if (dish) await addDishes([dish], at);
          return;
        }

        case 'add_multi': {
          if (!needDraft()) return;
          const at = say.length;
          const dishes = [];
          for (const it of r.items || []) {
            const dish = await resolveDish(it.itemPhrase, it.qty);
            if (dish) dishes.push(dish);
          }
          await addDishes(dishes, at);
          return;
        }

        case 'remove_item': {
          if (!needDraft()) return;
          const line = r.target === 'last' ? draft.lines[draft.lines.length - 1] : await findLine(r.itemPhrase);
          if (!line) {
            say.push(draft.lines.length
              ? { lineId: 'draft_not_in_order', params: { name: await spokenName(r.itemPhrase) } }
              : { lineId: 'draft_empty' });
            return;
          }
          // Same arithmetic the screen applies to a remove_line: take away the
          // count said (one when none was), and drop the line when it reaches 0.
          // The ack says what is left, so a captain who meant "all of it" hears it.
          const left = r.target === 'last' ? 0 : line.qty - (Number(r.qty) || 1);
          if (left > 0) {
            await save(draft.lines.map((l) => (l.lineId === line.lineId ? { ...l, qty: left } : l)));
            say.push({ lineId: 'draft_qty_set', params: { name: line.name, qty: left } });
          } else {
            await save(draft.lines.filter((l) => l.lineId !== line.lineId));
            say.push({ lineId: 'draft_line_removed', params: { name: line.name } });
          }
          return;
        }

        case 'set_quantity': {
          if (!needDraft()) return;
          const line = await findLine(r.itemPhrase);
          if (!line) {
            say.push(draft.lines.length
              ? { lineId: 'draft_not_in_order', params: { name: await spokenName(r.itemPhrase) } }
              : { lineId: 'draft_empty' });
            return;
          }
          const qty = Math.max(0, Math.min(99, Number(r.qty) || 1));
          if (qty === 0) {
            await save(draft.lines.filter((l) => l.lineId !== line.lineId));
            say.push({ lineId: 'draft_line_removed', params: { name: line.name } });
          } else {
            await save(draft.lines.map((l) => (l.lineId === line.lineId ? { ...l, qty } : l)));
            say.push({ lineId: 'draft_qty_set', params: { name: line.name, qty } });
          }
          return;
        }

        case 'add_note': {
          if (!needDraft()) return;
          const line = await findLine(r.itemPhrase);
          const note = String(r.note || '').trim();
          if (!line || !note) {
            say.push(line || !draft.lines.length
              ? { lineId: draft.lines.length ? 'ack_not_understood' : 'draft_empty' }
              : { lineId: 'draft_not_in_order', params: { name: await spokenName(r.itemPhrase) } });
            return;
          }
          const merged = line.note ? `${line.note}, ${note}` : note;
          await save(draft.lines.map((l) => (l.lineId === line.lineId ? { ...l, note: merged.slice(0, 200) } : l)));
          say.push({ lineId: 'draft_note_added', params: { name: line.name, note } });
          return;
        }

        case 'query_order':
        case 'query_total': {
          if (!needDraft()) return;
          say.push({ lineId: 'draft_readback', params: { tableNumber: draft.tableNumber, items: spokenLines(draft.lines) } });
          return;
        }

        case 'cancel_order': {
          // Naming a table is a check as well as a word: a captain cancelling table 4
          // must not lose table 7's order because that is the draft this device holds.
          if (r.table != null && !draft) {
            say.push({ lineId: 'draft_cancel_no_order', params: { tableNumber: r.table } });
            return;
          }
          if (!needDraft()) return;
          if (r.table != null && Number(r.table) !== Number(draft.tableNumber)) {
            say.push({ lineId: 'draft_cancel_other_table', params: { tableNumber: r.table, heldTable: draft.tableNumber } });
            return;
          }
          // Nothing on it, nothing to lose, so nothing to ask.
          if (draft.lines.length) {
            draft = await store.setCancelAsked(draft, new Date());
            say.push({ lineId: 'draft_cancel_ask', params: { tableNumber: draft.tableNumber } });
            return;
          }
          await cancelDraft();
          return;
        }

        case 'punch': {
          if (!draft) {
            // A retried "punch kar do" from a device that sent no turn id lands
            // here after the first one went through. Say it went through.
            const recent = await store.recentlyPunched(restaurantId, deviceId);
            say.push({ lineId: recent ? 'draft_already_punched' : 'draft_no_table' });
            return;
          }
          if (!draft.lines.length) { say.push({ lineId: 'draft_empty' }); return; }
          // open → punching is one conditional update: of two concurrent punches
          // of this draft exactly one gets past here.
          const claimed = await store.beginPunch(draft);
          if (!claimed) { say.push({ lineId: 'draft_already_punched' }); draft = null; return; }
          let result;
          try {
            result = await punch({ draft: claimed, ctx });
          } catch (err) {
            result = { ok: false, error: err.message };
          }
          if (result.ok) {
            await store.finishPunch(claimed, result);
            say.push({ lineId: 'draft_punched', params: { tableNumber: claimed.tableNumber } });
            draft = null;
          } else {
            // Back to open with every line intact: the captain can fix it and
            // punch again, or walk to the screen.
            draft = await store.failPunch(claimed, result.error);
            say.push({ lineId: 'draft_punch_failed' });
          }
          return;
        }

        default:
          say.push({ lineId: 'draft_not_supported' });
      }
    }

    await handle(route);
    return { say, draft: project(draft), misses };
  }

  return { apply };
}

const ASK = Symbol('ask');
const ZONE_KEYS = new Set(['ac', 'non_ac']);

/**
 * Which size to put on the line. Never guessed: a Half rung up as a Full is a
 * wrong bill. Legacy AC/non-AC "variants" are not sizes but the zone price, so
 * they follow the table, exactly as the punch prices them.
 */
function pickVariant(item, hint, draft) {
  const variants = item.priceVariants || [];
  if (!variants.length) return null;
  if (variants.every((v) => ZONE_KEYS.has(v.key))) {
    const key = draft?.isAc ? 'ac' : 'non_ac';
    return variants.find((v) => v.key === key) || null;
  }
  if (variants.length === 1) return variants[0];
  if (hint) {
    const h = String(hint).toLowerCase();
    const hit = variants.find((v) => String(v.label || '').toLowerCase() === h || String(v.key).toLowerCase() === h)
      || variants.find((v) => String(v.label || '').toLowerCase().includes(h));
    if (hit) return hit;
  }
  return ASK;
}

const variantLabels = (item) => (item.priceVariants || []).map((v) => v.label || v.key).filter(Boolean);

const candidateNames = (candidates) => candidates.slice(0, 3).map((c) => (typeof c === 'string' ? c : c.name)).filter(Boolean);

const spokenLines = (lines) => lines.map((l) => ({ name: spokenDishName(l.name, l.variantLabel), qty: l.qty }));

/** The read-only view C1 lets the response carry, for a screen that happens to be on. */
export function project(draft) {
  if (!draft) return null;
  return {
    draftId: String(draft._id ?? draft.id),
    status: draft.status,
    tableNumber: draft.tableNumber,
    lines: draft.lines.map((l) => ({
      lineId: l.lineId, name: l.name, qty: l.qty,
      ...(l.variantLabel ? { variantLabel: l.variantLabel } : {}),
      ...(l.note ? { note: l.note } : {}),
    })),
  };
}
