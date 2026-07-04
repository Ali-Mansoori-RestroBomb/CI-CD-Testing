export const DEFAULT_POLICY = {
  warmupDays: 21, warmupStart: 20, warmupCeiling: 300,
  hourlyCap: 60, minGapMs: 8000, maxGapMs: 45000,
  quietStartHour: 22, quietEndHour: 8, healthFloor: 40,
};

function ymd(now) {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function dailyAllowance(state, now, config) {
  const ageDays = Math.max(0, Math.floor((now - state.linkedAt) / 86400000));
  if (ageDays >= config.warmupDays) return config.warmupCeiling;
  // geometric ramp from warmupStart → warmupCeiling across warmupDays
  const ratio = ageDays / config.warmupDays;
  const val = config.warmupStart * Math.pow(config.warmupCeiling / config.warmupStart, ratio);
  return Math.min(config.warmupCeiling, Math.round(val));
}

function inQuietHours(now, config) {
  const h = new Date(now).getUTCHours();
  const { quietStartHour: s, quietEndHour: e } = config;
  return s < e ? (h >= s && h < e) : (h >= s || h < e);
}

export function evaluateSend(state, { now, rng, config = DEFAULT_POLICY }) {
  const deny = (reason) => ({ allow: false, reason, delayMs: 0, nextState: state });
  if (state.status === 'paused' || state.status === 'banned') return deny('paused');
  if ((state.healthScore ?? 100) < config.healthFloor) return deny('cooling');
  if (inQuietHours(now, config)) return deny('quiet_hours');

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
