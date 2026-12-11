/**
 * Smart waitlist: capacity-aware scoring, seating suggestions, merge suggestions, linger/overdue alerts.
 * No AI — pure algorithmic. Uses fitScore + waitBonus + priorityBonus for fairness.
 */
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import MergedTable from '../models/MergedTable.js';
import Restaurant from '../models/Restaurant.js';
import { localHour } from '../utils/analyticsPeriod.js';

const FAIRNESS_DECAY_MINUTES = 15;
const PRIORITY_WEIGHT = 0.5;
const BILL_TO_FREE_MINUTES = 10;
const DEFAULT_AVG_DINING_MINUTES = 45;
const DEFAULT_TURNOVER_BUFFER_MINUTES = 5;
const LINGER_THRESHOLD = 1.5;
const OVERDUE_QUOTED_THRESHOLD_MIN = 20;
const LEARNED_DINING_OUTLIER_MIN = 5;
const LEARNED_DINING_OUTLIER_MAX = 180;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function getSizeKey(partySize) {
  if (partySize <= 2) return 'small';
  if (partySize <= 4) return 'medium';
  if (partySize <= 6) return 'large';
  return 'xlarge';
}

// Day-part (lunch/dinner/other) by the outlet's wall-clock hour, not the server's.
function getDayPart(date, tz) {
  const hour = localHour(date, tz || 'Asia/Kolkata');
  if (hour >= 11 && hour < 15) return 'lunch';
  if (hour >= 18 && hour < 22) return 'dinner';
  return 'other';
}

async function resolveTimezone(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return r?.settings?.timezone || 'Asia/Kolkata';
}

// 30-day averages move by minutes per day, but this was recomputed from ~2,600
// sessions on every /orders/active-by-table poll from every till — 35% of API
// CPU in a lunch-time profile (2026-09-19). Cached per restaurant; concurrent
// callers share one computation; failures are not cached.
const SMART_AVG_TTL_MS = 5 * 60 * 1000;
const smartAvgCache = new Map(); // restaurantId -> { at, promise }
let smartAvgTtlMs = SMART_AVG_TTL_MS;

/** Test hook. */
export function _resetSmartAvgCache({ ttlMs = SMART_AVG_TTL_MS } = {}) {
  smartAvgCache.clear();
  smartAvgTtlMs = ttlMs;
}

/** Segment-aware average dining minutes. Falls back to null if insufficient data. */
export function getSmartAvgDining(restaurantId, tz) {
  const key = `${restaurantId}|${tz || ''}`;
  const now = Date.now();
  const hit = smartAvgCache.get(key);
  if (hit && now - hit.at < smartAvgTtlMs) return hit.promise;
  const promise = computeSmartAvgDining(restaurantId, tz);
  smartAvgCache.set(key, { at: now, promise });
  promise.catch(() => { if (smartAvgCache.get(key)?.promise === promise) smartAvgCache.delete(key); });
  if (smartAvgCache.size > 5000) {
    for (const [k, v] of smartAvgCache) if (now - v.at >= smartAvgTtlMs) smartAvgCache.delete(k);
  }
  return promise;
}

async function computeSmartAvgDining(restaurantId, tz) {
  const cutoff = new Date(Date.now() - THIRTY_DAYS_MS);
  const timezone = tz || (await resolveTimezone(restaurantId));
  const sessions = await TableSession.find({
    restaurantId,
    endedAt: { $exists: true, $ne: null },
    startedAt: { $gte: cutoff },
  })
    .select('startedAt endedAt partySize')
    .lean();

  const segments = {};
  sessions.forEach((s) => {
    const duration = (new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60000;
    if (duration < LEARNED_DINING_OUTLIER_MIN || duration > LEARNED_DINING_OUTLIER_MAX) return;
    const sizeKey = getSizeKey(s.partySize ?? 2);
    const dayPart = getDayPart(s.startedAt, timezone);
    const key = `${sizeKey}_${dayPart}`;
    if (!segments[key]) segments[key] = [];
    segments[key].push(duration);
  });

  const avgs = {};
  for (const [key, durations] of Object.entries(segments)) {
    if (durations.length >= 5) {
      avgs[key] = Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
    }
  }
  return Object.keys(avgs).length > 0 ? avgs : null;
}

/** Get single avg dining minute for a party (segment-aware or fallback). */
export async function getAvgDiningForParty(restaurantId, partySize, startedAt, fallbackAvg) {
  const timezone = await resolveTimezone(restaurantId);
  const smart = await getSmartAvgDining(restaurantId, timezone);
  if (smart) {
    const sizeKey = getSizeKey(partySize ?? 2);
    const dayPart = getDayPart(startedAt || Date.now(), timezone);
    const key = `${sizeKey}_${dayPart}`;
    if (smart[key] != null) return smart[key];
    const anyKey = Object.keys(smart).find((k) => k.startsWith(sizeKey));
    if (anyKey) return smart[anyKey];
  }
  return fallbackAvg ?? DEFAULT_AVG_DINING_MINUTES;
}

/** Linger detection: tables occupied beyond expected duration. */
export function detectLingeringTables(openSessions, avgDiningMin) {
  const now = Date.now();
  const avg = avgDiningMin ?? DEFAULT_AVG_DINING_MINUTES;
  return openSessions
    .filter((s) => {
      const startedMs = s.startedAt?.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime();
      const elapsed = (now - startedMs) / 60000;
      return elapsed > avg * LINGER_THRESHOLD && !s.billRequestedAt;
    })
    .map((s) => {
      const startedMs = s.startedAt?.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime();
      return {
        sessionId: s._id,
        tableId: s.tableId,
        durationMinutes: Math.round((now - startedMs) / 60000),
        expectedMinutes: avg,
      };
    });
}

/** Dynamic merge: suggest which free tables to combine for partySize. */
export function suggestDynamicMerge(partySize, availableTables) {
  const sorted = availableTables
    .filter((t) => (t.freeInMinutes ?? 0) <= 5)
    .sort((a, b) => (a.capacity ?? 0) - (b.capacity ?? 0));

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const combined = (sorted[i].capacity ?? 0) + (sorted[j].capacity ?? 0);
      if (combined >= partySize) {
        const sameFloor = (sorted[i].floorOrWing || '') === (sorted[j].floorOrWing || '');
        return {
          tables: [sorted[i], sorted[j]],
          totalCapacity: combined,
          sameFloor,
          waste: combined - partySize,
        };
      }
    }
  }
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      for (let k = j + 1; k < sorted.length; k++) {
        const combined =
          (sorted[i].capacity ?? 0) + (sorted[j].capacity ?? 0) + (sorted[k].capacity ?? 0);
        if (combined >= partySize) {
          return {
            tables: [sorted[i], sorted[j], sorted[k]],
            totalCapacity: combined,
            sameFloor: false,
            waste: combined - partySize,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Capacity-aware wait estimates with scoring. Replaces pure FIFO.
 * Returns entries with position, estimatedWaitMinutes, and optional fitScore for ordering.
 */
export function computeWaitEstimatesSmart(
  openSessions,
  waitlistEntries,
  tables,
  avgDiningMin,
  turnoverBufferMin,
  segmentAvgs
) {
  const now = Date.now();
  const avgMs = (avgDiningMin ?? DEFAULT_AVG_DINING_MINUTES) * 60 * 1000;
  const billToFreeMs = BILL_TO_FREE_MINUTES * 60 * 1000;

  const tableIdToSession = new Map();
  openSessions.forEach((s) => tableIdToSession.set(s.tableId?.toString(), s));

  const freeTables = tables.filter((t) => !tableIdToSession.has(t._id.toString()));
  const occupiedTables = tables.map((t) => {
    const id = t._id.toString();
    const session = tableIdToSession.get(id);
    if (!session) {
      return { ...t, idStr: id, expectedFreeAtMs: now, freeInMinutes: 0 };
    }
    const startedMs = session.startedAt?.getTime ? session.startedAt.getTime() : new Date(session.startedAt).getTime();
    let expectedFreeAtMs = startedMs + avgMs;
    if (session.billRequestedAt) {
      const billMs = session.billRequestedAt.getTime ? session.billRequestedAt.getTime() : new Date(session.billRequestedAt).getTime();
      expectedFreeAtMs = Math.min(expectedFreeAtMs, billMs + billToFreeMs);
    }
    const freeInMinutes = Math.max(0, Math.round((expectedFreeAtMs - now) / 60000));
    return {
      ...t,
      idStr: id,
      expectedFreeAtMs,
      freeInMinutes,
      capacity: t.capacity ?? 4,
      floorOrWing: t.floorOrWing,
    };
  });

  const waitingWithScores = waitlistEntries.map((entry) => {
    const partySize = Math.max(1, Number(entry.partySize) || 1);
    const createdAtMs = entry.createdAt?.getTime ? entry.createdAt.getTime() : new Date(entry.createdAt).getTime();
    const waitMinutes = (now - createdAtMs) / 60000;
    const waitBonus = waitMinutes / FAIRNESS_DECAY_MINUTES;
    const priorityBonus = (Number(entry.priority) || 0) * PRIORITY_WEIGHT;

    const bestFitTable = [...occupiedTables, ...freeTables]
      .filter((t) => (t.capacity ?? 4) >= partySize)
      .sort((a, b) => (a.expectedFreeAtMs ?? now) - (b.expectedFreeAtMs ?? now))[0];

    let fitScore = 0;
    if (bestFitTable) {
      const cap = bestFitTable.capacity ?? 4;
      fitScore = 1 / (cap - partySize + 1);
    }

    const score = fitScore + waitBonus + priorityBonus;
    const estimatedFreeAtMs = bestFitTable?.expectedFreeAtMs ?? now;
    const estimatedWaitMinutes = Math.round(
      Math.max(0, (estimatedFreeAtMs - now) / 60000) + (turnoverBufferMin ?? DEFAULT_TURNOVER_BUFFER_MINUTES)
    );

    return {
      ...entry,
      partySize,
      waitMinutes,
      fitScore,
      waitBonus,
      priorityBonus,
      score,
      bestFitTable: bestFitTable
        ? {
            _id: bestFitTable._id,
            tableNumber: bestFitTable.tableNumber,
            label: bestFitTable.label,
            capacity: bestFitTable.capacity,
            freeInMinutes: bestFitTable.freeInMinutes,
          }
        : null,
      estimatedWaitMinutes,
      estimatedFreeAtMs,
    };
  });

  const byScore = [...waitingWithScores].sort((a, b) => b.score - a.score);
  return byScore.map((entry, idx) => ({
    ...entry,
    position: idx + 1,
  }));
}

/**
 * Smart seating suggestions for floor captain: seatNow, seatSoon, needsMerge, overdue, lingerAlerts.
 */
export async function getSmartSeatingSuggestions(restaurantId) {
  const now = Date.now();
  const [
    restaurant,
    tablesRaw,
    openSessions,
    waitlistEntries,
    mergedGroups,
    learnedAvgDining,
  ] = await Promise.all([
    Restaurant.findById(restaurantId).select('settings').lean(),
    Table.find({ restaurantId, isActive: true })
      .select('_id tableNumber label capacity tableType floorOrWing')
      .lean(),
    TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
    WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
    MergedTable.find({ restaurantId }).lean(),
    getSmartAvgDining(restaurantId),
  ]);

  const tables = (tablesRaw || []).filter((t) => t.tableType !== 'room');
  const settings = restaurant?.settings || {};
  const segmentValues = learnedAvgDining && Object.keys(learnedAvgDining).length > 0
      ? Object.values(learnedAvgDining)
      : [];
    const avgDiningMin = segmentValues.length > 0
      ? Math.round(segmentValues.reduce((a, b) => a + b, 0) / segmentValues.length)
      : (Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES);
  const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;
  const avgMs = avgDiningMin * 60 * 1000;
  const billToFreeMs = BILL_TO_FREE_MINUTES * 60 * 1000;

  const tableIdToSession = new Map();
  openSessions.forEach((s) => tableIdToSession.set(s.tableId?.toString(), s));

  const tableOptions = tables.map((t) => {
    const idStr = t._id.toString();
    const session = tableIdToSession.get(idStr);
    let expectedFreeAtMs = now;
    if (session) {
      const startedMs = session.startedAt?.getTime ? session.startedAt.getTime() : new Date(session.startedAt).getTime();
      expectedFreeAtMs = startedMs + avgMs;
      if (session.billRequestedAt) {
        const billMs = session.billRequestedAt.getTime ? session.billRequestedAt.getTime() : new Date(session.billRequestedAt).getTime();
        expectedFreeAtMs = Math.min(expectedFreeAtMs, billMs + billToFreeMs);
      }
    }
    const freeInMinutes = Math.max(0, Math.round((expectedFreeAtMs - now) / 60000));
    return {
      _id: t._id,
      tableNumber: t.tableNumber,
      label: t.label,
      capacity: t.capacity ?? 4,
      floorOrWing: t.floorOrWing,
      idStr,
      expectedFreeAtMs,
      freeInMinutes,
      freeNow: freeInMinutes <= 0,
    };
  });

  const totalSeats = tableOptions.reduce((sum, t) => sum + (t.capacity ?? 0), 0);
  const occupiedSeats = tableOptions
    .filter((t) => !t.freeNow)
    .reduce((sum, t) => sum + (t.capacity ?? 0), 0);
  const occupancyPercent = totalSeats > 0 ? Math.round((occupiedSeats / totalSeats) * 100) : 0;
  const isPeak = occupancyPercent >= 70;

  const withEstimates = computeWaitEstimatesSmart(
    openSessions.map((s) => {
      const startedMs = s.startedAt?.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime();
      let expectedFreeAtMs = startedMs + avgMs;
      if (s.billRequestedAt) {
        const billMs = s.billRequestedAt.getTime ? s.billRequestedAt.getTime() : new Date(s.billRequestedAt).getTime();
        expectedFreeAtMs = Math.min(expectedFreeAtMs, billMs + billToFreeMs);
      }
      return { ...s, expectedFreeAt: expectedFreeAtMs };
    }),
    waitlistEntries,
    tableOptions,
    avgDiningMin,
    turnoverBufferMin,
    learnedAvgDining
  );

  const seatNow = [];
  const seatSoon = [];
  const needsMerge = [];
  const overdue = [];
  const usedTableIds = new Set();

  const freeTablesNow = tableOptions.filter((t) => t.freeNow);
  const freeTablesSoon = tableOptions.filter((t) => !t.freeNow && t.freeInMinutes <= 10);

  for (const entry of withEstimates) {
    const partySize = Math.max(1, entry.partySize ?? 1);
    const waitMinutes = Math.round((now - (entry.createdAt?.getTime ? entry.createdAt.getTime() : new Date(entry.createdAt).getTime())) / 60000);
    const quoted = entry.quotedWaitMinutes ?? 0;
    if (quoted > 0 && waitMinutes > quoted + 5) {
      overdue.push({
        entry: {
          _id: entry._id,
          guestName: entry.guestName,
          partySize,
          waitMinutes,
          quotedWaitMinutes: quoted,
        },
        reason: `${entry.guestName || 'Party'} (${partySize}) has waited ${waitMinutes} min (quoted ${quoted} min) — prioritize!`,
      });
    }

    const singleTable = freeTablesNow.find((t) => !usedTableIds.has(t.idStr) && (t.capacity ?? 4) >= partySize);
    if (singleTable) {
      const fitScore = 1 / ((singleTable.capacity ?? 4) - partySize + 1);
      seatNow.push({
        entry: { _id: entry._id, guestName: entry.guestName, partySize, waitMinutes, priority: entry.priority },
        table: { _id: singleTable._id, tableNumber: singleTable.tableNumber, label: singleTable.label, capacity: singleTable.capacity },
        fitScore: Math.round(fitScore * 100) / 100,
        reason: `Party of ${partySize} → Table ${singleTable.tableNumber} (${singleTable.capacity}-top, free now)`,
      });
      usedTableIds.add(singleTable.idStr);
      continue;
    }

    const soonTable = freeTablesSoon.find((t) => !usedTableIds.has(t.idStr) && (t.capacity ?? 4) >= partySize);
    if (soonTable) {
      seatSoon.push({
        entry: { _id: entry._id, guestName: entry.guestName, partySize, waitMinutes },
        table: {
          _id: soonTable._id,
          tableNumber: soonTable.tableNumber,
          label: soonTable.label,
          capacity: soonTable.capacity,
          freeInMinutes: soonTable.freeInMinutes,
        },
        reason: `Party of ${partySize} → Table ${soonTable.tableNumber} (${soonTable.capacity}-top, free in ~${soonTable.freeInMinutes} min)`,
      });
      usedTableIds.add(soonTable.idStr);
      continue;
    }

    const mergeCandidate = suggestDynamicMerge(partySize, [...freeTablesNow, ...freeTablesSoon].filter((t) => !usedTableIds.has(t.idStr)));
    if (mergeCandidate && mergeCandidate.tables.length >= 2) {
      needsMerge.push({
        entry: { _id: entry._id, guestName: entry.guestName, partySize },
        suggestedTables: mergeCandidate.tables.map((t) => ({
          _id: t._id,
          tableNumber: t.tableNumber,
          capacity: t.capacity,
          freeInMinutes: t.freeInMinutes,
        })),
        totalCapacity: mergeCandidate.totalCapacity,
        reason: `Party of ${partySize} — merge ${mergeCandidate.tables.map((t) => `Table ${t.tableNumber} (${t.capacity})`).join(' + ')}`,
      });
    }
  }

  const lingerAlerts = detectLingeringTables(
    openSessions.map((s) => ({
      ...s,
      billRequestedAt: s.billRequestedAt,
    })),
    avgDiningMin
  ).map((item) => {
    const table = tables.find((t) => t._id.toString() === item.tableId?.toString());
    return {
      table: table ? { _id: table._id, tableNumber: table.tableNumber, capacity: table.capacity ?? 4 } : item,
      sessionId: item.sessionId,
      durationMinutes: item.durationMinutes,
      expectedMinutes: item.expectedMinutes,
      reason: `Table ${table?.tableNumber ?? '?'} (${item.durationMinutes} min, avg ${item.expectedMinutes} min) — check if they need anything`,
    };
  });

  return {
    occupancyPercent,
    isPeak,
    seatNow,
    seatSoon,
    needsMerge,
    overdue,
    lingerAlerts,
    waitlist: withEstimates,
  };
}
