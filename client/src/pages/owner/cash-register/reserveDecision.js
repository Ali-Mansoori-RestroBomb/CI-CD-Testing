/**
 * Decide the cashSource for an expense being recorded.
 *
 * Only a CASH expense larger than today's drawer prompts. On confirm it's paid from the
 * overall reserve ('reserve'); otherwise it comes from today's drawer ('drawer'). A null
 * return means the user cancelled the prompt and the save should be aborted.
 *
 * @param {object} o
 * @param {string} o.paymentMode
 * @param {number} o.amount
 * @param {number|null} o.drawerExpected  today's drawer available cash; null = no open drawer
 * @param {() => boolean} o.confirm        asks the owner; true = take from reserve
 * @returns {'drawer' | 'reserve' | null}
 */
export function resolveCashSource({ paymentMode, amount, drawerExpected, confirm }) {
  if (paymentMode !== 'cash') return 'drawer';
  if (drawerExpected == null) return 'drawer'; // no open drawer → behaves as today
  if (Number(amount) > Number(drawerExpected)) {
    return confirm() ? 'reserve' : null;
  }
  return 'drawer';
}
