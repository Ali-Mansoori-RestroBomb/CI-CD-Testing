import { NOTE_STATUSES, NOTE_LANGS } from '../models/ChotuNote.js';
import ChotuPrefs, { PREF_VOLUMES } from '../models/ChotuPrefs.js';
import * as notes from '../services/chotu/notes.service.js';
import * as goals from '../services/chotu/goals.service.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { isScreen } from '../services/chotu/screens.js';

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
    if (topic !== undefined && typeof topic !== 'string') return res.status(400).json({ error: 'Invalid topic' });
    if (before !== undefined && !notes.parseCursor(before)) return res.status(400).json({ error: 'Invalid before' });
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

/** GET /chotu/days?from&to — the mood calendar's window (B7.1). */
export async function getDays(req, res, next) {
  try {
    const restaurant = req.chotuRestaurant;
    const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
    const today = businessDayKey(new Date(), tz, businessDayOffsetMinutes(restaurant));
    const win = notes.dayWindow({ from: req.query.from, to: req.query.to, today });
    if (win.error) return res.status(400).json({ error: win.error });
    const days = await notes.listDays({ restaurant, staffId: req.user.id, from: win.from, to: win.to });
    res.json({ from: win.from, to: win.to, days });
  } catch (err) { next(err); }
}

/** GET /chotu/strip?screen= — one screen's strip and its marks (B8.1). */
export async function getStrip(req, res, next) {
  try {
    const { screen } = req.query;
    if (!isScreen(screen)) return res.status(400).json({ error: 'Unknown screen' });
    res.json(await notes.buildStrip({ ...who(req), screen }));
  } catch (err) { next(err); }
}

/** GET /chotu/today — one payload for the notebook. */
export async function getToday(req, res, next) {
  try {
    const today = await notes.buildToday({ restaurant: req.chotuRestaurant, staffId: req.user.id, tier: req.chotuTier });
    // Goals are owner-only (B7.3); /today is also open to managers.
    if (req.user.role !== 'owner') today.goals = [];
    res.json(today);
  } catch (err) { next(err); }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const PREF_KEYS = ['whatsapp', 'volume', 'lang', 'quietHours', 'mutedTopics'];
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const prefsView = (p) => ({
  whatsapp: p.whatsapp,
  volume: p.volume,
  lang: p.lang,
  quietHours: { start: p.quietHours?.start ?? null, end: p.quietHours?.end ?? null },
  mutedTopics: p.mutedTopics ?? [],
});

/** Returns an error string, or null when `body` is an acceptable prefs patch. */
function prefsError(body) {
  if (!isPlain(body)) return 'Body must be an object';
  const bad = Object.keys(body).find((k) => !PREF_KEYS.includes(k));
  if (bad) return `Unknown field: ${bad}`;
  if ('whatsapp' in body && typeof body.whatsapp !== 'boolean') return 'whatsapp must be a boolean';
  if ('volume' in body && !PREF_VOLUMES.includes(body.volume)) return 'Invalid volume';
  if ('lang' in body && !NOTE_LANGS.includes(body.lang)) return 'Invalid lang';
  if ('quietHours' in body) {
    const q = body.quietHours;
    if (!isPlain(q) || Object.keys(q).some((k) => k !== 'start' && k !== 'end')) return 'quietHours must be { start, end }';
    const ok = (v) => v === null || (typeof v === 'string' && HHMM.test(v));
    if (!ok(q.start) || !ok(q.end) || q.start === undefined || q.end === undefined) return 'quietHours start/end must be HH:MM or null';
    if ((q.start === null) !== (q.end === null)) return 'quietHours needs both start and end, or neither';
  }
  if ('mutedTopics' in body) {
    const m = body.mutedTopics;
    if (!Array.isArray(m) || m.length > 20 || m.some((t) => typeof t !== 'string' || !t.trim())) {
      return 'mutedTopics must be up to 20 non-empty strings';
    }
  }
  return null;
}

/** GET /chotu/prefs — my prefs; creates defaults on first read. */
export async function getPrefs(req, res, next) {
  try {
    const { restaurantId, staffId } = who(req);
    res.json({ prefs: prefsView(await ChotuPrefs.forUser(restaurantId, staffId)) });
  } catch (err) { next(err); }
}

/** PATCH /chotu/prefs — whitelisted keys only. */
export async function patchPrefs(req, res, next) {
  try {
    const error = prefsError(req.body);
    if (error) return res.status(400).json({ error });
    const { restaurantId, staffId } = who(req);
    // Ensure the row exists first so the update never has to upsert (which
    // could hit E11000 on a concurrent first write).
    await ChotuPrefs.forUser(restaurantId, staffId);
    const $set = {};
    for (const k of Object.keys(req.body)) {
      if (k === 'quietHours') {
        $set['quietHours.start'] = req.body.quietHours.start;
        $set['quietHours.end'] = req.body.quietHours.end;
      } else $set[k] = req.body[k];
    }
    const doc = await ChotuPrefs.findOneAndUpdate({ restaurantId, staffId }, { $set }, { new: true, runValidators: true });
    res.json({ prefs: prefsView(doc) });
  } catch (err) { next(err); }
}


/** GET /chotu/goals — list goals for this outlet. */
export async function listGoals(req, res, next) {
  try {
    const items = await goals.listGoals({
      restaurantId: req.params.restaurantId,
    });

    return res.json({ goals: items });
  } catch (err) {
    return next(err);
  }
}

/** POST /chotu/goals — create an owner goal. */
export async function createGoal(req, res, next) {
  try {
    // Body first: the outlet and author come from the URL and the token, never the request.
    const goal = await goals.createGoal({
      ...req.body,
      restaurantId: req.params.restaurantId,
      createdBy: req.user.id,
    });

    return res.status(201).json({ goal });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }

    return next(err);
  }
}

/** PATCH /chotu/goals/:id — edit an active goal. */
export async function updateGoal(req, res, next) {
  try {
    const goal = await goals.updateGoal({
      ...req.body,
      restaurantId: req.params.restaurantId,
      goalId: req.params.id,
    });

    if (!goal) {
      return res.status(404).json({ error: 'Not found' });
    }

    return res.json({ goal });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }

    return next(err);
  }
}

/** POST /chotu/goals/:id/archive — archive an active goal. */
export async function archiveGoal(req, res, next) {
  try {
    const goal = await goals.archiveGoal({
      restaurantId: req.params.restaurantId,
      goalId: req.params.id,
    });

    if (!goal) {
      return res.status(404).json({ error: 'Not found' });
    }

    return res.json({ goal });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }

    return next(err);
  }
}
