/**
 * Map a recognized command intent to a board action descriptor — pure, testable.
 * The action descriptor is dispatched by the (gateway) integration layer to the real
 * order endpoints / socket; keeping this mapping pure makes the loop unit-testable.
 *
 * ctx: { currentOrderId } — the order the cook is currently being called out to make.
 */
export function intentToAction(intent, ctx = {}) {
  const { currentOrderId, qty, resolved, itemPhrase } = ctx;
  switch (intent) {
    // Kitchen (unchanged)
    case 'done':
      return currentOrderId ? { action: 'mark_ready', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'next':
      return { action: 'callout_next' };
    case 'repeat':
      return { action: 'callout_repeat' };
    case 'hold':
      return currentOrderId ? { action: 'hold', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'skip':
      return { action: 'skip' };
    // Floor
    case 'add_item':
      if (resolved && resolved.itemId) {
        return { action: 'add_line', itemId: resolved.itemId, qty: qty || 1 };
      }
      // Heard a real item word but it maps to several dishes — ask which, don't guess.
      if (resolved && resolved.ambiguous) {
        return { action: 'clarify', reason: 'ambiguous_item', qty: qty || 1, candidates: resolved.candidates || [], phrase: itemPhrase || '' };
      }
      return { action: 'clarify', reason: 'unresolved_item', phrase: itemPhrase || '' };
    case 'remove_item':
      if (ctx.target === 'last') return { action: 'remove_line', target: 'last' };
      if (resolved && resolved.itemId) {
        return { action: 'remove_line', itemId: resolved.itemId, qty: qty || 1 };
      }
      if (resolved && resolved.ambiguous) {
        return { action: 'clarify', reason: 'ambiguous_item', candidates: resolved.candidates || [], phrase: itemPhrase || '' };
      }
      return { action: 'clarify', reason: 'unresolved_item', phrase: itemPhrase || '' };
    case 'cancel_order':
      return { action: 'cancel_order', ...(ctx.table != null ? { table: ctx.table } : {}) };
    case 'apply_offer':
      return { action: 'apply_offer', phrase: ctx.itemPhrase || '' };
    case 'add_note':
      return { action: 'add_note', itemPhrase: ctx.itemPhrase || '', note: ctx.note || '' };
    case 'set_quantity':
      if (resolved && resolved.itemId) return { action: 'set_qty', itemId: resolved.itemId, qty: qty || 1, resolvedName: resolved.name };
      if (!itemPhrase) return { action: 'set_qty', target: 'last', qty: qty || 1 };
      if (resolved && resolved.ambiguous) return { action: 'clarify', reason: 'ambiguous_item', candidates: resolved.candidates || [], phrase: itemPhrase };
      return { action: 'clarify', reason: 'unresolved_item', phrase: itemPhrase };
    case 'open_table':
      return { action: 'open_table', table: ctx.table };
    case 'open_counter':
      return { action: 'open_counter' };
    case 'hold_order':
      return { action: 'hold_order' };
    case 'mode_dinein':
      return { action: 'set_mode', mode: 'dinein' };
    case 'mode_takeaway':
      return { action: 'set_mode', mode: 'takeaway' };
    case 'mode_delivery':
      return { action: 'set_mode', mode: 'delivery' };
    case 'set_customer':
      return { action: 'set_customer', name: ctx.name, phone: ctx.phone };
    case 'query_total':
      return { action: 'speak_total' };
    case 'query_order':
      return { action: 'speak_order' };
    case 'repeat_order':
      return { action: 'repeat_order' };
    case 'punch':
      return { action: 'punch' };
    case 'settle': {
      // money → read-back + confirm (parent §4.3). `table` set when settling a specific
      // spot-map table ("settle table 4"); method optional.
      const a = { action: 'confirm_settle' };
      if (ctx.method) a.method = ctx.method;
      if (ctx.table != null) a.table = ctx.table;
      return a;
    }
    case 'print':
      return { action: 'print' };
    default:
      return { action: 'none', reason: 'unrecognized' };
  }
}
