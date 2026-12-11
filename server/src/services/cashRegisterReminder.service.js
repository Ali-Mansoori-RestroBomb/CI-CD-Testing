/**
 * Cash-register (drawer) open/close push reminders.
 *
 * Two nudges, each sent at most once per BUSINESS day (de-duped via
 * Restaurant.cashRegisterReminderState):
 *   OPEN  — no drawer is running. Fired both at opening time (operating hours)
 *           and when the first order of the day arrives with no open drawer.
 *   CLOSE — a drawer is still open. Fired both at closing time (operating hours)
 *           and when a drawer is left open past the end of its business day.
 *
 * Delivered to owner/manager/cashier via web push (sendPushToStaffByRole),
 * linking to the Cash Register page. Gated on the `shiftReports` plan feature +
 * settings.cashRegister.remindersEnabled (default true).
 */
import Restaurant from '../models/Restaurant.js';
import ShiftReport from '../models/ShiftReport.js';
import { hasPlanFeature } from '../config/plans.js';
import { isRestaurantOpen, businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { createNotification } from './notification.service.js';

const CASH_REGISTER_URL = '/cash-register';

/**
 * Pure decision — given an outlet's current state, which reminders are due?
 * De-dup is applied here via lastOpenDay/lastCloseDay so callers only send when
 * the return flag is true. Kept side-effect free so it is unit-testable.
 */
export function decideCashRegisterReminders({
  remindersEnabled,
  hasOpenDrawer,
  drawerOpenDay,
  isOpen,
  hoursConfigured,
  businessDay,
  lastOpenDay,
  lastCloseDay,
}) {
  if (remindersEnabled === false) return { open: false, close: false };
  let open = false;
  let close = false;

  // OPEN: no drawer running. Fire at opening time (hours configured + open now).
  // The order-activity trigger (first order, no drawer) is handled separately.
  if (!hasOpenDrawer && lastOpenDay !== businessDay && hoursConfigured && isOpen) {
    open = true;
  }

  // CLOSE: a drawer is still open. Fire at closing time (hours configured + closed
  // now) OR when it was left open past the end of its business day (rolled over).
  if (hasOpenDrawer && lastCloseDay !== businessDay) {
    const closedNow = hoursConfigured && !isOpen;
    const rolledOver = !!drawerOpenDay && drawerOpenDay !== businessDay;
    if (closedNow || rolledOver) close = true;
  }
  return { open, close };
}

// createNotification writes the in-app notification (bell + notification:new socket)
// AND fires the web push (fireStaffPush via PUSH_ROLES) in one call.
async function sendOpenReminder(io, restaurant) {
  await createNotification(io, {
    restaurantId: restaurant._id,
    type: 'cash_register_open',
    title: 'Open your cash register',
    body: `${restaurant.name || 'Your outlet'} has orders coming in but no register is open. Tap to open the drawer and start the day.`,
    severity: 'warning',
    deepLink: CASH_REGISTER_URL,
  });
}

async function sendCloseReminder(io, restaurant, drawer) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const openedAt = drawer?.openedAt ? new Date(drawer.openedAt) : null;
  const when = openedAt
    ? openedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: tz })
    : null;
  await createNotification(io, {
    restaurantId: restaurant._id,
    type: 'cash_register_close',
    title: 'Close your cash register',
    body: `The register drawer${when ? ` opened at ${when}` : ''} is still open. Tap to close it and reconcile the day.`,
    severity: 'warning',
    deepLink: CASH_REGISTER_URL,
  });
}

/**
 * Cron sweep — evaluate every active outlet using the register and send any due
 * open/close reminder. Returns the number of reminders sent (for logging/tests).
 */
export async function runCashRegisterReminderSweep(io, now = new Date()) {
  const restaurants = await Restaurant.find({ 'plan.isActive': true })
    .select(
      'name plan settings.timezone settings.businessDayStart settings.operatingHours settings.cashRegister cashRegisterReminderState'
    )
    .lean();

  let sent = 0;
  for (const r of restaurants) {
    try {
      if (!hasPlanFeature(r, 'shiftReports')) continue;
      if (r?.settings?.cashRegister?.remindersEnabled === false) continue;

      const tz = r?.settings?.timezone || 'Asia/Kolkata';
      const offset = businessDayOffsetMinutes(r);
      const businessDay = businessDayKey(now, tz, offset);
      const hoursConfigured =
        Array.isArray(r?.settings?.operatingHours) && r.settings.operatingHours.length > 0;
      const isOpen = isRestaurantOpen(r, now);

      const drawer = await ShiftReport.findOne({ restaurantId: r._id, status: 'open' })
        .select('openedAt shiftDate')
        .lean();
      const drawerOpenDay = drawer
        ? businessDayKey(drawer.openedAt || drawer.shiftDate, tz, offset)
        : null;

      const decision = decideCashRegisterReminders({
        remindersEnabled: r?.settings?.cashRegister?.remindersEnabled,
        hasOpenDrawer: !!drawer,
        drawerOpenDay,
        isOpen,
        hoursConfigured,
        businessDay,
        lastOpenDay: r?.cashRegisterReminderState?.lastOpenDay || null,
        lastCloseDay: r?.cashRegisterReminderState?.lastCloseDay || null,
      });

      if (decision.open) {
        await sendOpenReminder(io, r);
        await Restaurant.updateOne(
          { _id: r._id },
          { $set: { 'cashRegisterReminderState.lastOpenDay': businessDay } }
        );
        sent += 1;
      }
      if (decision.close) {
        await sendCloseReminder(io, r, drawer);
        await Restaurant.updateOne(
          { _id: r._id },
          { $set: { 'cashRegisterReminderState.lastCloseDay': businessDay } }
        );
        sent += 1;
      }
    } catch (err) {
      console.error('[cash-register-reminder] sweep error for', r?._id?.toString(), err.message);
    }
  }
  return sent;
}

/**
 * Order-activity OPEN trigger — call (fire-and-forget) when an order is created.
 * If the register is closed and we have not reminded today, nudge to open it.
 * Cheap common case: once a drawer is open, this returns after one indexed
 * ShiftReport lookup.
 */
export async function notifyRegisterClosedOnOrder(io, restaurantId, now = new Date()) {
  try {
    const drawer = await ShiftReport.findOne({ restaurantId, status: 'open' })
      .select('_id')
      .lean();
    if (drawer) return; // register already open — nothing to do

    const r = await Restaurant.findById(restaurantId)
      .select('name plan settings.timezone settings.businessDayStart settings.cashRegister cashRegisterReminderState')
      .lean();
    if (!r || !hasPlanFeature(r, 'shiftReports')) return;
    if (r?.settings?.cashRegister?.remindersEnabled === false) return;

    const tz = r?.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(r);
    const businessDay = businessDayKey(now, tz, offset);
    if ((r?.cashRegisterReminderState?.lastOpenDay || null) === businessDay) return; // already reminded today

    await sendOpenReminder(io, r);
    await Restaurant.updateOne(
      { _id: r._id },
      { $set: { 'cashRegisterReminderState.lastOpenDay': businessDay } }
    );
  } catch (err) {
    console.error('[cash-register-reminder] order trigger error:', err.message);
  }
}
