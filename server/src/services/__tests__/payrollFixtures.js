// server/src/services/__tests__/payrollFixtures.js
//
// Not a *.test.js file on purpose: the runner globs `*.test.js`, and a helper
// with no tests in it would report as an empty suite.
import Restaurant from '../../models/Restaurant.js';
import Staff from '../../models/Staff.js';
import StaffEmployment from '../../models/StaffEmployment.js';
import DailyAttendance from '../../models/DailyAttendance.js';
import StaffAdjustment from '../../models/StaffAdjustment.js';
import PayRun from '../../models/PayRun.js';
import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';

/** September 2026: 30 days, the 1st is a Tuesday. */
export const PERIOD = { year: 2026, month: 9 };
export const utc = (d, y = 2026, m = 9) => new Date(Date.UTC(y, m - 1, d));

export async function wipe() {
  await Promise.all([
    Restaurant.deleteMany({}), Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), StaffAdjustment.deleteMany({}), PayRun.deleteMany({}),
    Expense.deleteMany({}), ExpenseCategory.deleteMany({}),
  ]);
}

export async function seedRestaurant(payroll = {}) {
  const r = await Restaurant.create({
    name: 'Sip & Kush', segment: 'cafe',
    owner: { name: 'Owner', email: `o${Date.now()}${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    settings: { payroll },
  });
  return r._id.toString();
}

/** A person with an employment record. `over` overrides the employment. */
export async function seedPerson(restaurantId, name, over = {}) {
  const s = await Staff.create({
    restaurantId, name, phone: `9${Math.floor(Math.random() * 1e9)}`, passwordHash: 'x', role: 'kitchen',
  });
  const emp = await StaffEmployment.create({
    restaurantId, staffId: s._id, designation: 'Cook',
    wageBasis: 'monthly', wageAmount: 30000,
    dutyStart: '09:00', dutyEnd: '18:00', weeklyOff: [], ...over,
  });
  return { staffId: s._id.toString(), staff: s, employment: emp };
}

/**
 * One LOCKED register per date in `days`. `days` is a map of day-of-month to
 * an array of `{ staffId, ...entryOverrides }`.
 */
export async function seedLockedDays(restaurantId, days) {
  for (const [dom, entries] of Object.entries(days)) {
    await DailyAttendance.create({
      restaurantId, date: utc(Number(dom)), status: 'locked', lockedAt: new Date(),
      entries: entries.map((e) => ({
        status: 'present', leaveType: null, leavePaid: null,
        inTime: '09:00', outTime: null, shiftCount: null, lateMinutes: 0, incomplete: false,
        ...e,
      })),
    });
  }
}

/** Every day of September 2026 locked, everyone present, nobody late. */
export async function seedWholeMonth(restaurantId, staffIds, over = {}) {
  const days = {};
  for (let d = 1; d <= 30; d += 1) days[d] = staffIds.map((staffId) => ({ staffId, ...over }));
  await seedLockedDays(restaurantId, days);
}

export const salaryCategory = (restaurantId) => ExpenseCategory.create({
  restaurantId: null, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour', isDefault: true,
});

export const mockRes = () => ({
  statusCode: 200, body: null, headers: {},
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  setHeader(k, v) { this.headers[k] = v; return this; },
  send(b) { this.body = b; return this; },
  end(b) { this.body = b; return this; },
});
export const next = (err) => { if (err) throw err; };
export const ownerReq = (restaurantId, over = {}) => ({
  params: { restaurantId, ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { id: restaurantId, role: 'owner', restaurantId, name: 'Owner' },
});
