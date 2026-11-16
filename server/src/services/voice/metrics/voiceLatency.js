/**
 * Pure latency + cost recorder for the voice measurement harness (Phase A).
 * Timestamps are passed in (never read from the clock here) so it is fully
 * testable and deterministic. Total latency is measured from end-of-speech to
 * user-perceivable feedback — the number that matters (parent spec §9a).
 */
function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  const idx = Math.ceil((p / 100) * sortedAsc.length) - 1;
  return sortedAsc[Math.min(Math.max(idx, 0), sortedAsc.length - 1)];
}

export function createLatencyRecorder({ sttRatePerHour = 30 } = {}) {
  const rows = [];

  function record({ transport, surface, endOfSpeechMs, feedbackMs, sttMs = null, audioSeconds = 0 }) {
    rows.push({
      transport, surface,
      totalMs: feedbackMs - endOfSpeechMs,
      sttMs, audioSeconds,
    });
  }

  function summarize() {
    const byTransport = {};
    const groups = new Map();
    for (const r of rows) {
      if (!groups.has(r.transport)) groups.set(r.transport, []);
      groups.get(r.transport).push(r);
    }
    for (const [transport, grp] of groups) {
      const lat = grp.map((r) => r.totalMs).sort((a, b) => a - b);
      const avgAudio = grp.reduce((s, r) => s + r.audioSeconds, 0) / grp.length;
      byTransport[transport] = {
        count: grp.length,
        p50: percentile(lat, 50),
        p95: percentile(lat, 95),
        estRupeesPerUtterance: Number(((avgAudio / 3600) * sttRatePerHour).toFixed(4)),
      };
    }
    return { byTransport };
  }

  return { record, summarize, rows };
}
