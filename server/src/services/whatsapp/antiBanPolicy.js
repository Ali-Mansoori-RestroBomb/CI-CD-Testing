export const DEFAULT_POLICY = {
  warmupDays: 21, warmupStart: 20, warmupCeiling: 300,
  hourlyCap: 60, minGapMs: 8000, maxGapMs: 45000,
  quietStartHour: 22, quietEndHour: 8, healthFloor: 40,
  // Quiet hours are shop-local India time; a config without quietTz reads UTC.
  quietTz: 'Asia/Kolkata',
  // New-number "safe mode": for the first safeModeDays after linking, cap daily sends
  // hard and (in the gateway) require an EXPLICIT opt-in — a fresh number sending
  // business media to cold recipients is the #1 WhatsApp ban trigger.
  safeModeDays: 14, safeModeDailyCap: 10,
};

function ageDaysOf(state, now) {
  return Math.max(0, Math.floor((now - state.linkedAt) / 86400000));
}

/** A number is in "safe mode" for its first safeModeDays after linking. */
export function isInSafeMode(state, now, config = DEFAULT_POLICY) {
  return ageDaysOf(state, now) < config.safeModeDays;
}

function ymd(now) {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function dailyAllowance(state, now, config) {
  const ageDays = ageDaysOf(state, now);
  let cap;
  if (ageDays >= config.warmupDays) {
    cap = config.warmupCeiling;
  } else {
    // geometric ramp from warmupStart → warmupCeiling across warmupDays
    const ratio = ageDays / config.warmupDays;
    const val = config.warmupStart * Math.pow(config.warmupCeiling / config.warmupStart, ratio);
    cap = Math.min(config.warmupCeiling, Math.round(val));
  }
  // New-number safe mode caps daily volume hard on top of the ramp.
  if (ageDays < config.safeModeDays) cap = Math.min(cap, config.safeModeDailyCap);
  return cap;
}

function inQuietHours(now, config) {
  const h = config.quietTz
    ? Number(new Intl.DateTimeFormat('en-GB', { timeZone: config.quietTz, hour: 'numeric', hourCycle: 'h23' }).format(now))
    : new Date(now).getUTCHours();
  const { quietStartHour: s, quietEndHour: e } = config;
  return s < e ? (h >= s && h < e) : (h >= s || h < e);
}

export function evaluateSend(state, { now, rng, config = DEFAULT_POLICY, ignoreQuietHours = false }) {
  const deny = (reason) => ({ allow: false, reason, delayMs: 0, nextState: state });
  if (state.status === 'paused' || state.status === 'banned') return deny('paused');
  if ((state.healthScore ?? 100) < config.healthFloor) return deny('cooling');
  // ignoreQuietHours skips this check only; pause, health, caps and jitter still apply.
  if (!ignoreQuietHours && inQuietHours(now, config)) return deny('quiet_hours');

  const today = ymd(now);
  const dailyCount = state.dailyYmd === today ? state.dailyCount : 0;
  if (dailyCount >= dailyAllowance(state, now, config)) return deny('daily_cap');

  const hourFresh = now - state.hourStart < 3600000;
  const hourlyCount = hourFresh ? state.hourlyCount : 0;
  if (hourlyCount >= config.hourlyCap) return deny('hourly_cap');

  const delayMs = Math.round(config.minGapMs + rng() * (config.maxGapMs - config.minGapMs));
  const nextState = {
    ...state,
    dailyYmd: today,
    dailyCount: dailyCount + 1,
    hourStart: hourFresh ? state.hourStart : now,
    hourlyCount: hourlyCount + 1,
    lastSendAt: now,
  };
  return { allow: true, reason: null, delayMs, nextState };
}
