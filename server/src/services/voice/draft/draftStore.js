/**
 * Every Mongo write the order draft makes (F3, #172), behind the interface
 * draftTurn.js is tested against (see __tests__/fakeStore.js for the same
 * contract in memory).
 *
 * Each state change is one conditional update, so the store — not the caller —
 * is what makes two racing turns safe: a line write against a stale `rev` and a
 * second punch of the same draft both match nothing.
 */
const HOUR = 3600 * 1000;

function conflict(message) {
  const err = new Error(message);
  err.status = 409;
  err.code = 'DRAFT_CONFLICT';
  return err;
}

/** Lean doc → what draftTurn works with: ids as strings, so equality is plain ===. */
function plain(doc) {
  if (!doc) return null;
  return {
    ...doc,
    _id: String(doc._id),
    tableId: String(doc.tableId),
    lines: (doc.lines || []).map((l) => ({ ...l, menuItemId: String(l.menuItemId) })),
  };
}

export function makeDraftStore({
  VoiceDraft,
  now = () => new Date(),
  ttlMs = 12 * HOUR,
  recentPunchMs = 10 * 60 * 1000,
  stalePunchMs = 2 * 60 * 1000,
}) {
  const expiry = () => new Date(now().getTime() + ttlMs);

  /** This person's open drafts, newest first, wherever they started them. Reads only. */
  async function forStaff(restaurantId, staffId) {
    if (!staffId) return [];
    const docs = await VoiceDraft.find({ restaurantId, staffId: String(staffId), active: true, status: 'open' })
      .sort({ updatedAt: -1 }).lean();
    return docs.map(plain);
  }

  /**
   * Move one open draft to the device its person is now speaking on. One conditional
   * update, so it cannot take a draft that is mid-punch.
   */
  async function adopt(draft, deviceId) {
    try {
      const doc = await VoiceDraft.findOneAndUpdate(
        { _id: draft._id, active: true, status: 'open' },
        { $set: { deviceId, expiresAt: expiry() } },
        { new: true },
      ).lean();
      return plain(doc);
    } catch (err) {
      // This device gained a draft in the same instant; that one is the live one.
      if (err?.code === 11000) return plain(await VoiceDraft.findOne({ restaurantId: draft.restaurantId, deviceId, active: true }).lean());
      throw err;
    }
  }

  async function active(restaurantId, deviceId) {
    const doc = await VoiceDraft.findOne({ restaurantId, deviceId, active: true }).lean();
    // A punch that never finished (the process died mid-call) would otherwise pin
    // this device's draft slot until the TTL. Whether the order landed is unknown,
    // so it is released with the reason recorded, and the screen is the truth.
    if (doc?.status === 'punching' && now() - doc.updatedAt > stalePunchMs) {
      await VoiceDraft.updateOne(
        { _id: doc._id, status: 'punching' },
        { $set: { status: 'abandoned', active: false, punchError: 'punch did not finish' } },
      );
      return null;
    }
    return plain(doc);
  }

  async function open({ restaurantId, deviceId, staffId, table, replacing }) {
    // Only ever replaces an EMPTY draft — the caller refuses otherwise, and the
    // filter makes sure a dish added in between is not thrown away.
    if (replacing) {
      await VoiceDraft.updateOne(
        { _id: replacing._id, active: true, status: 'open', 'lines.0': { $exists: false } },
        { $set: { status: 'abandoned', active: false } },
      );
    }
    try {
      const doc = await VoiceDraft.create({
        restaurantId, deviceId, staffId: staffId ? String(staffId) : null,
        tableId: table._id, tableNumber: table.tableNumber, isAc: table.isAc === true,
        expiresAt: expiry(),
      });
      return plain(doc.toObject());
    } catch (err) {
      if (err?.code === 11000) throw conflict('this device already has an open draft');
      throw err;
    }
  }

  async function saveLines(draft, lines) {
    const doc = await VoiceDraft.findOneAndUpdate(
      { _id: draft._id, rev: draft.rev, status: 'open' },
      { $set: { lines, expiresAt: expiry() }, $inc: { rev: 1 } },
      { new: true },
    ).lean();
    if (!doc) throw conflict('draft changed underneath this turn');
    return plain(doc);
  }

  async function abandon(draft) {
    await VoiceDraft.updateOne(
      { _id: draft._id, status: 'open' },
      { $set: { status: 'abandoned', active: false } },
    );
  }

  async function setCancelAsked(draft, at) {
    const doc = await VoiceDraft.findOneAndUpdate(
      { _id: draft._id, status: 'open' },
      { $set: { cancelAskedAt: at } },
      { new: true },
    ).lean();
    return plain(doc);
  }

  async function beginPunch(draft) {
    const doc = await VoiceDraft.findOneAndUpdate(
      { _id: draft._id, status: 'open', 'lines.0': { $exists: true } },
      { $set: { status: 'punching', punchError: null } },
      { new: true },
    ).lean();
    return plain(doc);
  }

  async function finishPunch(draft, { orderId, orderNumber }) {
    await VoiceDraft.updateOne(
      { _id: draft._id, status: 'punching' },
      { $set: { status: 'punched', active: false, orderId, orderNumber: orderNumber ?? null, punchedAt: now() } },
    );
  }

  async function failPunch(draft, error) {
    const doc = await VoiceDraft.findOneAndUpdate(
      { _id: draft._id, status: 'punching' },
      { $set: { status: 'open', punchError: String(error || 'punch failed').slice(0, 300), expiresAt: expiry() } },
      { new: true },
    ).lean();
    return plain(doc);
  }

  async function recentlyPunched(restaurantId, deviceId) {
    const doc = await VoiceDraft.findOne({
      restaurantId, deviceId, status: 'punched',
      punchedAt: { $gte: new Date(now().getTime() - recentPunchMs) },
    }).sort({ punchedAt: -1 }).lean();
    return plain(doc);
  }

  return { active, forStaff, adopt, open, saveLines, setCancelAsked, abandon, beginPunch, finishPunch, failPunch, recentlyPunched };
}
