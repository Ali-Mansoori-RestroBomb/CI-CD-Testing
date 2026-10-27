/**
 * B2.1 (#202) — how good a day was, 1 to 5, and the two reasons why.
 *
 * The night note asks the owner "aaj ka din kaisa raha, 1 se 5". **Their reply is
 * the truth.** This is only what Chotu says when no reply comes by the next
 * morning — so the number matters less than the reasons beside it. An owner who
 * reads "3 — dinner slow, 2 staff chhutti" can agree or argue; a bare 3 is
 * something they can only ignore. PRD 3.3 measures agreement within ±1, which is
 * why the inputs are observable facts and not a mood.
 *
 * Pure on purpose: every weight and every sentence lives here, so tuning the
 * scorer after the pilot is one tested file and not a hunt (PRD 11).
 *
 * Inputs (PRD 11, v1):
 *  - net sales against the same weekday's 4-week median — **the largest weight**
 *  - a business day closed after 00:30
 *  - complaints and 1-2 star reviews that day
 *  - staff absences against roster, where HR attendance is on
 *  - stock-outs of top-10 dishes during service
 */

/** Everything tunable, in one place. Tune after the pilot, not before. */
export const WEIGHTS = Object.freeze({
  /**
   * Sales moves the score on its own, and nothing else may outrank it: the bands
   * span the full 1-5 range while every other signal is a fraction of a point.
   * An owner's own sense of a day tracks the till more than anything else on this
   * list, and agreeing with them is the whole job.
   */
  salesBands: Object.freeze([
    { atLeast: 1.15, score: 5, code: 'sales_up' },
    { atLeast: 1.05, score: 4, code: 'sales_up' },
    // A day ON the median is a 3, not a 4. "Theek tha" is what an owner says
    // about an average day, and agreeing with them is the whole job — scoring
    // every ordinary day a 4 would drift high and lose the ±1 agreement in PRD 3.3.
    { atLeast: 0.90, score: 3, code: 'sales_ok' },
    // 1 is kept for a genuinely terrible day. A third down is a bad day, not a
    // disaster, so the 2 band is wide.
    { atLeast: 0.60, score: 2, code: 'sales_down' },
    { atLeast: 0,    score: 1, code: 'sales_down' },
  ]),
  /** With no median to compare against, assume an ordinary day and say so. */
  noHistoryScore: 3,
  lateClose: 0.5,
  perComplaint: 0.35,
  complaintCap: 1.0,
  perAbsence: 0.4,
  absenceCap: 1.2,
  perStockOut: 0.25,
  stockOutCap: 0.75,
  /**
   * Everything that is not sales, together, may cost at most this much. Without
   * it the small signals sum to 3.45 points and a day with complaints, absences,
   * stock-outs and a late close outranks a third off the till — which inverts
   * "net sales carries the largest weight" (PRD 11). Sales has to stay the anchor.
   */
  otherSignalsCap: 1.2,
  /**
   * At or above this much of the median, a late close and top-dish stock-outs
   * stop counting against the day: on a night like that they are consequences of
   * the volume, not faults. You closed late because you were full, and you ran
   * out of the top dishes because you sold them.
   *
   * Getting this wrong is how an owner learns to ignore the score — "my best
   * night all month and Chotu gave me a 4" is the end of the feature. They are
   * still NAMED as reasons, because "3 top dishes khatam" on a busy night is
   * worth knowing; they just do not subtract.
   *
   * Complaints and absences are not forgiven this way. A complaint is a
   * complaint however busy it was, and being short-staffed on the busiest night
   * is worse, not better.
   */
  busyNightRatio: 1.15,
  /** Past this hour:minute a close is late (PRD 11: after 00:30). */
  lateCloseAfter: Object.freeze({ hour: 0, minute: 30 }),
});

const clamp = (n) => Math.min(5, Math.max(1, n));

/**
 * Round halves DOWN, against the day.
 *
 * With Math.round a half-point penalty on a band value disappears — an average
 * day with a late close is 3 - 0.5 = 2.5, which rounds back up to 3 — so four of
 * the five inputs would be decorative at every band centre. Rounding against the
 * day means a problem Chotu bothered to name actually shows in the number.
 */
const roundHalfDown = (n) => -Math.round(-n);
const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * @param {{
 *   netSales?: number, weekdayMedian?: number|null,
 *   closedAt?: Date|null, complaints?: number, lowReviews?: number,
 *   absences?: number, attendanceEnabled?: boolean, topDishStockOuts?: number,
 * }} day
 * @returns {{ score: 1|2|3|4|5, reasons: {code: string, text: string, impact: number}[] }}
 *   `reasons` always holds exactly two, biggest first.
 */
export function scoreDay(day = {}) {
  const {
    netSales = 0, weekdayMedian = null, closedAt = null,
    complaints = 0, lowReviews = 0,
    absences = 0, attendanceEnabled = false, topDishStockOuts = 0,
  } = day;

  const reasons = [];
  let score;
  let ratio = null;

  // --- sales, the anchor -----------------------------------------------------
  const haveMedian = Number.isFinite(weekdayMedian) && weekdayMedian > 0;
  if (!haveMedian) {
    score = WEIGHTS.noHistoryScore;
    reasons.push({
      code: 'no_history',
      text: 'abhi chaar hafte ka data nahi hai',
      // Ranked above the small signals but below a real sales move: it explains
      // the score without claiming the day was average.
      impact: 2,
    });
  } else {
    ratio = netSales / weekdayMedian;
    const band = WEIGHTS.salesBands.find((b) => ratio >= b.atLeast) ?? WEIGHTS.salesBands.at(-1);
    score = band.score;
    const pct = Math.round(Math.abs(ratio - 1) * 100);
    reasons.push({
      code: band.code,
      text: band.code === 'sales_up' ? `sales median se ${pct}% upar`
        : band.code === 'sales_down' ? `sales median se ${pct}% neeche`
        : 'sales median ke aas-paas',
      // A sales move dominates by design; a flat day leaves room for the small
      // signals to be the thing worth saying.
      impact: band.code === 'sales_ok' ? 1 : 3 + pct / 100,
    });
  }

  // --- the smaller signals, each a fraction of a point ----------------------
  let other = 0; // non-sales penalties, capped together below
  const sour = complaints + lowReviews;
  if (sour > 0) {
    const hit = Math.min(sour * WEIGHTS.perComplaint, WEIGHTS.complaintCap);
    other += hit;
    reasons.push({
      code: 'complaints',
      text: `${sour} ${plural(sour, 'complaint', 'complaints')}`,
      impact: hit,
    });
  }

  // Only where the roster is actually kept. Reading "no absences" off a store
  // with no HR would be an invented fact, not a quiet day.
  if (attendanceEnabled && absences > 0) {
    const hit = Math.min(absences * WEIGHTS.perAbsence, WEIGHTS.absenceCap);
    other += hit;
    reasons.push({
      code: 'absences',
      text: `${absences} staff chhutti pe`,
      impact: hit,
    });
  }

  // A busy night earns these two: named, not charged for. See busyNightRatio.
  const busy = ratio !== null && ratio >= WEIGHTS.busyNightRatio;

  if (topDishStockOuts > 0) {
    const hit = busy ? 0 : Math.min(topDishStockOuts * WEIGHTS.perStockOut, WEIGHTS.stockOutCap);
    other += hit;
    reasons.push({
      code: 'stock_outs',
      text: `${topDishStockOuts} top ${plural(topDishStockOuts, 'dish', 'dishes')} khatam`,
      impact: hit,
    });
  }

  if (isLateClose(closedAt)) {
    // `impact` is what the signal COST, not what it is worth in general: the
    // reasons are ranked by it, and a forgiven late close claiming 0.5 would
    // take the second slot from a complaint that really did subtract 0.35 —
    // telling the owner about the thing that did not matter. Same shape as the
    // stock-out above.
    const hit = busy ? 0 : WEIGHTS.lateClose;
    other += hit;
    reasons.push({ code: 'late_close', text: 'band hone mein der hui', impact: hit });
  }

  score -= Math.min(other, WEIGHTS.otherSignalsCap);

  // --- two reasons, always --------------------------------------------------
  reasons.sort((a, b) => b.impact - a.impact);
  // A day where nothing stood out still owes the owner a second sentence, or the
  // note reads like Chotu had nothing to say and sent it anyway. Sales always
  // pushes exactly one reason — a band or `no_history` — so at most one filler
  // is ever needed, and a 'nothing stood out at all' branch would be dead code.
  if (reasons.length < 2) {
    reasons.push({ code: 'nothing_wrong', text: 'koi dikkat nahi', impact: 0 });
  }

  return { score: clamp(roundHalfDown(score)), reasons: reasons.slice(0, 2) };
}

/**
 * True when the business day closed after 00:30. Compared in UTC because the
 * caller (B2.2) resolves the store's own business day; a second timezone guess
 * here would fight it.
 */
function isLateClose(closedAt) {
  if (!(closedAt instanceof Date) || Number.isNaN(closedAt.getTime())) return false;
  const { hour, minute } = WEIGHTS.lateCloseAfter;
  const mins = closedAt.getUTCHours() * 60 + closedAt.getUTCMinutes();
  // Only the small hours count: a close at 23:00 is a normal night, not a late one.
  return mins > hour * 60 + minute && closedAt.getUTCHours() < 6;
}
