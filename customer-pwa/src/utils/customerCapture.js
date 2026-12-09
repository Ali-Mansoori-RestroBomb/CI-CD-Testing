/**
 * Whether the customer must identify themselves before the app will place an
 * order, and what is still missing.
 *
 * settings.pwaCustomerCapture is 'optional' (the default, and what every outlet
 * had before this) or 'mandatory'. La Tinns asked for mandatory on 2026-11-13:
 * a dine-in order with no name and no number is one the counter cannot call out
 * and cannot follow up on.
 *
 * Kept as a pure function rather than inline in CartPage because the cart is a
 * 900-line component — a rule buried in its click handler is a rule nobody can
 * test, and this one decides whether an order can be placed at all.
 */

/** @param {object} settings  the restaurant's public settings blob */
export function customerCaptureRequired(settings) {
  return (settings?.pwaCustomerCapture ?? 'optional') === 'mandatory';
}

/**
 * @param {object} opts
 * @param {boolean} opts.required
 * @param {string}  opts.name
 * @param {string}  opts.phone      the number the order will carry
 * @param {(p: string) => boolean} [opts.isValidPhone]
 * @returns {{ field: 'name'|'phone', message: string } | null} null = may order
 */
export function missingCustomerDetails({ required, name, phone, isValidPhone } = {}) {
  if (!required) return null;

  if (!String(name ?? '').trim()) {
    return { field: 'name', message: 'Enter your name to place the order.' };
  }

  const p = String(phone ?? '').trim();
  if (!p) {
    return { field: 'phone', message: 'Enter your mobile number to place the order.' };
  }
  // Only a format check — there is no OTP here. A number that cannot be dialled
  // is the same as no number for the counter staff who have to ring it.
  if (typeof isValidPhone === 'function' && !isValidPhone(p)) {
    return { field: 'phone', message: 'Enter a valid 10-digit mobile number.' };
  }

  return null;
}
