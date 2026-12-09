/**
 * Can a failed offline op ever succeed if we send it again?
 *
 * This matters because the client keeps every failure queued and retries it on
 * each reconnect. A business-rule rejection can never succeed — the bill is
 * already closed, the document has moved on — so those ops retry for ever, and
 * a queued op still influences the UI. That is what leaves a spot map showing a
 * table as free no matter what the server says.
 *
 * Infrastructure failures are the opposite: a timeout or a dropped connection
 * absolutely can succeed later, so they must stay queued. Getting this
 * classification wrong in that direction would throw away a real order, so the
 * default is DELIBERATELY "retryable" — only a recognised business rejection is
 * called terminal.
 */

/** Errors our own controllers throw to say "this can never apply". */
const TERMINAL_MESSAGES = [
  /no open session for this table/i,
  /no matching document found for id/i, // Mongoose VersionError: the doc moved on
  /valid tableid required/i,
  /password required/i,
  /already (settled|paid|cancelled|closed)/i,
  /order not found/i,
  /session not found/i,
];

/** Mongoose error names that mean the payload itself is unacceptable. */
const TERMINAL_NAMES = new Set(['VersionError', 'ValidationError', 'CastError', 'StrictModeError']);

/**
 * @param {unknown} err
 * @returns {boolean} true only when a retry is provably pointless
 */
export function isTerminalOpError(err) {
  if (!err) return false;
  if (TERMINAL_NAMES.has(err.name)) return true;
  const msg = String(err.message ?? err);
  return TERMINAL_MESSAGES.some((re) => re.test(msg));
}
