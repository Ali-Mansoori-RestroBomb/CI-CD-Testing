import { NOTE_STATUSES } from '../models/ChotuNote.js';
import * as notes from '../services/chotu/notes.service.js';

// Chotu notes. B1.3 adds the notes API here; the tier probe comes first so the
// client can decide what to render before it asks for anything else.

/** GET /restaurants/:restaurantId/chotu/tier — `requireChotu` has already resolved it. */
export function getTier(req, res) {
  res.json({ tier: req.chotuTier });
}

const who = (req) => ({ restaurantId: req.params.restaurantId, staffId: req.user.id });

/** GET /chotu/notes?status&topic&before&limit — my notes on this outlet. */
export async function listNotes(req, res, next) {
  try {
    const { status, topic, before, limit } = req.query;
    if (status !== undefined && !NOTE_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (before !== undefined && Number.isNaN(new Date(before).getTime())) return res.status(400).json({ error: 'Invalid before' });
    res.json(await notes.listNotes({ ...who(req), status, topic, before, limit }));
  } catch (err) { next(err); }
}

async function act(req, res, next, action, minutes) {
  try {
    const note = await notes.actOnNote({ ...who(req), noteId: req.params.id, action, minutes });
    if (!note) return res.status(404).json({ error: 'Not found' });
    res.json({ note });
  } catch (err) { next(err); }
}

export const markRead = (req, res, next) => act(req, res, next, 'read');
export const markDone = (req, res, next) => act(req, res, next, 'done');

/** POST /chotu/notes/:id/snooze { minutes } — integer 15..1440, default 120. */
export function snooze(req, res, next) {
  const minutes = req.body?.minutes ?? 120;
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440) {
    return res.status(400).json({ error: 'minutes must be an integer from 15 to 1440' });
  }
  return act(req, res, next, 'snooze', minutes);
}

/** GET /chotu/today — one payload for the notebook. */
export async function getToday(req, res, next) {
  try {
    res.json(await notes.buildToday({ restaurant: req.chotuRestaurant, staffId: req.user.id, tier: req.chotuTier }));
  } catch (err) { next(err); }
}
