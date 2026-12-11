/**
 * Punch a draft through the SAME controller the Fast POS punch button calls
 * (`createManualOrder`), invoked with a synthetic req/res exactly as the offline
 * replay does (offline.controller.js `invokeController`). Pricing, the table
 * session, KOT, `order:new` and therefore `onOrderPunched` (C4) are all that
 * code's — none of it is re-implemented for voice.
 *
 * The caller's identity rides through unchanged: whoever spoke is who punched.
 */
export function makePunchDraft({ createManualOrder }) {
  return async function punch({ draft, ctx: req }) {
    const items = draft.lines.map((l) => ({
      menuItemId: l.menuItemId,
      quantity: l.qty,
      ...(l.note ? { instructions: l.note } : {}),
      ...(l.variantKey ? { variantKey: l.variantKey, variantLabel: l.variantLabel } : {}),
    }));
    const fakeReq = {
      user: req.user,
      params: { restaurantId: req.params.restaurantId },
      body: { tableId: draft.tableId, items },
      query: {},
      app: req.app,
    };
    let captured = null;
    let thrown = null;
    const fakeRes = {
      _code: 200,
      status(c) { this._code = c; return this; },
      json(b) { captured = { code: this._code, body: b }; return this; },
    };
    await createManualOrder(fakeReq, fakeRes, (e) => { thrown = e; });
    if (thrown) return { ok: false, error: thrown.message };
    if (!captured) return { ok: false, error: 'no response from punch' };
    if (captured.code >= 400) return { ok: false, error: captured.body?.error || `punch failed (${captured.code})` };
    return { ok: true, orderId: captured.body._id, orderNumber: captured.body.orderNumber };
  };
}
