/**
 * In-memory stand-in for draftStore.js with the same contract, so draftTurn's
 * tests run with no Mongo. The real store has its own test against Mongo.
 */
export function makeFakeStore() {
  const drafts = [];
  let seq = 0;
  const clone = (d) => (d ? { ...d, lines: d.lines.map((l) => ({ ...l })) } : null);
  const find = (id) => drafts.find((d) => d._id === id);

  return {
    drafts,
    async forStaff(restaurantId, staffId) {
      return [...drafts].reverse().filter((d) => d.restaurantId === restaurantId && d.staffId === staffId && d.active && d.status === 'open').map(clone);
    },
    async adopt(draft, deviceId) {
      const d = find(draft._id);
      if (!d || !d.active || d.status !== 'open') return null;
      d.deviceId = deviceId;
      return clone(d);
    },
    async active(restaurantId, deviceId) {
      return clone(drafts.find((d) => d.restaurantId === restaurantId && d.deviceId === deviceId && d.active));
    },
    async open({ restaurantId, deviceId, staffId, table, replacing }) {
      if (replacing) Object.assign(find(replacing._id), { active: false, status: 'abandoned' });
      const d = {
        _id: `d${++seq}`, restaurantId, deviceId, staffId, tableId: table._id, tableNumber: table.tableNumber,
        isAc: !!table.isAc, status: 'open', active: true, lines: [], rev: 0,
      };
      drafts.push(d);
      return clone(d);
    },
    async saveLines(draft, lines) {
      const d = find(draft._id);
      if (d.rev !== draft.rev || d.status !== 'open') { const e = new Error('conflict'); e.code = 'DRAFT_CONFLICT'; throw e; }
      d.lines = lines.map((l) => ({ ...l }));
      d.rev += 1;
      return clone(d);
    },
    async setCancelAsked(draft, at) {
      const d = find(draft._id);
      d.cancelAskedAt = at;
      return clone(d);
    },
    async abandon(draft) { Object.assign(find(draft._id), { active: false, status: 'abandoned' }); },
    async beginPunch(draft) {
      const d = find(draft._id);
      if (d.status !== 'open' || !d.lines.length) return null;
      d.status = 'punching';
      return clone(d);
    },
    async finishPunch(draft, { orderId, orderNumber }) {
      Object.assign(find(draft._id), { status: 'punched', active: false, orderId, orderNumber, punchedAt: Date.now() });
    },
    async failPunch(draft, error) {
      const d = find(draft._id);
      Object.assign(d, { status: 'open', punchError: error });
      return clone(d);
    },
    async recentlyPunched(restaurantId, deviceId) {
      return clone([...drafts].reverse().find((d) => d.restaurantId === restaurantId && d.deviceId === deviceId && d.status === 'punched'));
    },
  };
}
