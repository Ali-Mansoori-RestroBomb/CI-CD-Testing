/**
 * B9.5 (#223) — the goal the owner set, and whether today's pace reaches it.
 *
 * The shape is borrowed from ChatGPT's dots: not "you are at 62%", which tells
 * you nothing you can act on this morning, but "roz ₹30,000 chahiye" — the one
 * number that decides what today has to be.
 *
 * Owner only, and only in the morning: a goal line at 11pm is a verdict, and
 * at 9am it is a plan.
 *
 * The maths is deliberately straight-line. A seasonal curve would be more
 * accurate and far less trustworthy — an owner can check "₹1.2 lakh of ₹2
 * lakh, 4 days left, so ₹20,000 a day" on their fingers, and a number they
 * cannot check is a number they will not act on.
 */
import ChotuGoal from '../../../models/ChotuGoal.js';

/** Inclusive day count between two YYYY-MM-DD, or 0 when `to` is before `from`. */
export function daysInclusive(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const WORDING = Object.freeze({
  hinglish: {
    done: (t) => `${t}: pura ho gaya.`,
    lastDay: (t, left) => `${t}: aaj aakhri din. ${left} baaki.`,
    onTrack: (t, have, per) => `${t}: ${have} ho gaya. Roz ${per} — aise hi chala to ho jayega.`,
    behind: (t, have, left, days, per) => `${t}: ${have} hua, ${left} baaki. ${days} din mein roz ${per} chahiye.`,
  },
  en: {
    done: (t) => `${t}: done.`,
    lastDay: (t, left) => `${t}: last day. ${left} to go.`,
    onTrack: (t, have, per) => `${t}: ${have} so far. ${per} a day — at this rate it lands.`,
    behind: (t, have, left, days, per) => `${t}: ${have} so far, ${left} to go. That is ${per} a day for ${days} days.`,
  },
  hi: {
    done: (t) => `${t}: पूरा हो गया।`,
    lastDay: (t, left) => `${t}: आज आख़िरी दिन। ${left} बाकी।`,
    onTrack: (t, have, per) => `${t}: ${have} हो गया। रोज़ ${per} — ऐसे ही चला तो हो जाएगा।`,
    behind: (t, have, left, days, per) => `${t}: ${have} हुआ, ${left} बाकी। ${days} दिन में रोज़ ${per} चाहिए।`,
  },
});

/**
 * The pace line for one revenue goal, or null when there is nothing to say.
 *
 * Pure. `goal` is a ChotuGoal; `today` is the outlet's business day.
 */
export function paceLine({ goal, today, lang = 'hinglish' }) {
  const target = Number(goal?.target);
  if (!Number.isFinite(target) || target <= 0) return null;
  const value = Number(goal?.progress?.value) || 0;
  const total = daysInclusive(goal.startDay, goal.endDay);
  if (!total) return null;
  // Not started yet: a plan for a week that has not begun is noise.
  if (today < goal.startDay) return null;
  // Over: the Monday review is where a finished goal is talked about.
  if (today > goal.endDay) return null;

  const w = WORDING[lang] || WORDING.hinglish;
  const elapsed = Math.min(total, daysInclusive(goal.startDay, today));
  const left = daysInclusive(today, goal.endDay);
  const remaining = Math.max(0, target - value);
  const facts = {
    target, value, remaining, daysTotal: total, daysElapsed: elapsed, daysLeft: left,
  };

  if (remaining === 0) {
    return { body: w.done(goal.title), severity: 'info', facts: { ...facts, state: 'done' } };
  }
  // `left` counts today, so it is never 0 inside the window; 1 means today is it.
  if (left <= 1) {
    return { body: w.lastDay(goal.title, inr(remaining)), severity: 'attention', facts: { ...facts, perDay: remaining, state: 'last_day' } };
  }

  const perDay = remaining / left;
  // Straight-line: where a goal that was going to land would be by now.
  const expected = target * (elapsed / total);
  const onTrack = value >= expected;
  facts.perDay = perDay;
  facts.expected = expected;

  return onTrack
    ? { body: w.onTrack(goal.title, inr(value), inr(perDay)), severity: 'info', facts: { ...facts, state: 'on_track' } }
    : { body: w.behind(goal.title, inr(value), inr(remaining), left, inr(perDay)), severity: 'attention', facts: { ...facts, state: 'behind' } };
}

export const goalPaceSource = {
  key: 'goal_pace',
  slots: ['morning'],
  // Goals are a full-tier, owner-only feature (B7.3) — so is the line about them.
  minTier: 'full',
  async collect({ restaurant, businessDay }) {
    const goals = await ChotuGoal.find({
      restaurantId: restaurant._id, status: 'active', type: 'revenue',
    }).sort({ createdAt: 1 }).limit(3).lean();

    const out = [];
    for (const goal of goals) {
      const line = paceLine({ goal, today: businessDay });
      if (!line) continue;
      out.push({
        role: 'owner',
        kind: 'morning',
        topic: 'sales',
        severity: line.severity,
        body: line.body,
        facts: { ...line.facts, goalId: String(goal._id) },
        screen: 'reports',
        deepLink: '/chotu',
        // One line per goal per day — the sweep may run forty times.
        dedupeKey: `goal-pace-${goal._id}`,
      });
    }
    return out;
  },
};

export default goalPaceSource;
