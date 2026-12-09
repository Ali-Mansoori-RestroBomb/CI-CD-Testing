/**
 * Seed a throwaway HRMS + payroll demo store on the DEV database.
 *
 * Creates (or re-creates) one restaurant with both HR gates open, four people
 * covering all four wage bases, a locked previous month of attendance, a
 * part-locked current month, and an approved advance in the C1 ledger — enough
 * for a pay run to compute, approve and pay end to end.
 *
 *   USE_DEV_DB=1 node src/scripts/seed-hr-demo.js            # dry run
 *   USE_DEV_DB=1 node src/scripts/seed-hr-demo.js --apply
 *   USE_DEV_DB=1 node src/scripts/seed-hr-demo.js --drop --apply
 *
 * Refuses to run without USE_DEV_DB=1. This writes demo people, wages and
 * attendance; it has no business anywhere near a production database.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { hashPassword } from '../services/auth.service.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const drop = argv.includes('--drop');

if (process.env.USE_DEV_DB !== '1') {
  console.error('Refusing to run without USE_DEV_DB=1 — this seeds demo wages and attendance.');
  process.exit(1);
}
if (!process.env.MONGODB_URI_DEV) {
  console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set.');
  process.exit(1);
}

const STORE_NAME = 'HR Demo Kitchen';
const OWNER_EMAIL = 'hrdemo@test.local';
const OWNER_PHONE = '9000000123';
const OWNER_PASSWORD = 'HrDemo@12345';

/** 0 = Sunday. Duty times are 'HH:mm', never Date objects. */
const PEOPLE = [
  {
    name: 'Demo Manager',
    email: 'hrdemo.manager@test.local',
    role: 'manager',
    designation: 'Floor Manager',
    wageBasis: 'monthly',
    wageAmount: 30000,
    dutyStart: '10:00',
    dutyEnd: '22:00',
    weeklyOff: [0],
    bankAccountNumber: '000111222333',
    bankIfsc: 'HDFC0000123',
  },
  {
    name: 'Demo Cook',
    email: 'hrdemo.cook@test.local',
    role: 'kitchen',
    designation: 'Line Cook',
    wageBasis: 'daily',
    wageAmount: 800,
    dutyStart: '09:00',
    dutyEnd: '21:00',
    weeklyOff: [1],
    bankAccountNumber: '000111222444',
    bankIfsc: 'ICIC0000456',
  },
  {
    name: 'Demo Helper',
    email: 'hrdemo.helper@test.local',
    role: 'kitchen',
    designation: 'Kitchen Helper',
    wageBasis: 'per_shift',
    wageAmount: 500,
    dutyStart: '11:00',
    dutyEnd: '23:00',
    weeklyOff: [2],
    bankAccountNumber: '',
    bankIfsc: '',
  },
  {
    name: 'Demo Server',
    email: 'hrdemo.server@test.local',
    role: 'captain',
    designation: 'Steward',
    wageBasis: 'hourly',
    wageAmount: 120,
    dutyStart: '12:00',
    dutyEnd: '20:00',
    weeklyOff: [3],
    bankAccountNumber: '000111222555',
    bankIfsc: 'SBIN0000789',
  },
];

/** Attendance dates are UTC midnight, matching `parseDateParam` in the controller. */
const utcDay = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const addMinutes = (hhmm, mins) => {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (h * 60 + m + mins + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/**
 * One day's entry per person. Deterministic variation so the month contains
 * something worth looking at: a late arrival, an absence, a paid leave, a
 * half day — every branch the rules engine has to price.
 */
function entriesFor(date, people) {
  const dow = date.getUTCDay();
  const dom = date.getUTCDate();
  return people.map(({ staffId, emp }, i) => {
    if (emp.weeklyOff.includes(dow)) {
      return { staffId, status: 'week_off', leaveType: null, leavePaid: null, inTime: null, outTime: null, shiftCount: null, lateMinutes: null, incomplete: false };
    }
    // One absence a month, on a different day per person.
    if (dom === 5 + i * 3) {
      return { staffId, status: 'absent', leaveType: null, leavePaid: null, inTime: null, outTime: null, shiftCount: null, lateMinutes: null, incomplete: false };
    }
    // One leave a month, paid decision left to the rules (`leavePaid: null`).
    if (dom === 12 + i) {
      return { staffId, status: 'leave', leaveType: i % 2 ? 'sick' : 'casual', leavePaid: null, inTime: null, outTime: null, shiftCount: null, lateMinutes: null, incomplete: false };
    }
    // One half day a month.
    if (dom === 20 + i) {
      return {
        staffId, status: 'half_day', leaveType: null, leavePaid: null,
        inTime: emp.dutyStart, outTime: addMinutes(emp.dutyStart, 3 * 60),
        shiftCount: 1, lateMinutes: 0, incomplete: false,
      };
    }
    // Three lates spread through the month — enough to trip `latesPerDayCut: 3`.
    const late = [7, 14, 21].includes(dom) ? 25 : 0;
    return {
      staffId,
      status: 'present',
      leaveType: null,
      leavePaid: null,
      inTime: addMinutes(emp.dutyStart, late),
      outTime: emp.dutyEnd,
      shiftCount: 1,
      lateMinutes: late,
      incomplete: false,
    };
  });
}

await mongoose.connect(process.env.MONGODB_URI_DEV);
console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);

const existing = await Restaurant.findOne({ name: STORE_NAME });

if (drop && existing) {
  console.log(`--drop: removing ${STORE_NAME} [${existing._id}] and everything under it`);
  if (apply) {
    await Promise.all([
      Staff.deleteMany({ restaurantId: existing._id }),
      StaffEmployment.deleteMany({ restaurantId: existing._id }),
      DailyAttendance.deleteMany({ restaurantId: existing._id }),
      StaffAdjustment.deleteMany({ restaurantId: existing._id }),
      mongoose.connection.collection('payruns').deleteMany({ restaurantId: existing._id }),
      Restaurant.deleteOne({ _id: existing._id }),
    ]);
  }
  await mongoose.disconnect();
  console.log(apply ? 'dropped.' : '(dry run — nothing written)');
  process.exit(0);
}

let restaurant = existing;
if (!restaurant) {
  console.log(`create restaurant "${STORE_NAME}"  owner=${OWNER_EMAIL}  password=${OWNER_PASSWORD}`);
  if (apply) {
    restaurant = await Restaurant.create({
      name: STORE_NAME,
      segment: 'restro',
      city: 'Mumbai',
      owner: {
        name: 'HR Demo Owner',
        email: OWNER_EMAIL,
        phone: OWNER_PHONE,
        passwordHash: await hashPassword(OWNER_PASSWORD),
      },
    });
  }
} else {
  console.log(`reuse restaurant "${STORE_NAME}" [${restaurant._id}]`);
}

if (!apply) {
  console.log('\n(dry run — nothing written. Re-run with --apply.)');
  await mongoose.disconnect();
  process.exit(0);
}

const rid = restaurant._id;

// Both gates open, plus the two things the kiosk refuses to pair without.
await Restaurant.updateOne(
  { _id: rid },
  {
    $set: {
      'plan.tier': 'growth',
      'plan.isActive': true,
      'flags.hrms': true,
      'location.type': 'Point',
      'location.coordinates': [72.8777, 19.076],
      'settings.hrSelfMarking.enabled': true,
      'settings.hrSelfMarking.fenceMeters': 50,
    },
  }
);
console.log('gates: plan.tier=growth  plan.isActive=true  flags.hrms=true  location set  self-marking on (fence 50 m)');

// People — Staff carries the login, StaffEmployment carries the wage. Never both.
const people = [];
for (const p of PEOPLE) {
  let staff = await Staff.findOne({ restaurantId: rid, email: p.email });
  if (!staff) {
    staff = await Staff.create({
      restaurantId: rid,
      name: p.name,
      email: p.email,
      role: p.role,
      passwordHash: await hashPassword(OWNER_PASSWORD),
      createdBy: rid,
      createdByModel: 'Restaurant',
    });
  }
  const emp = await StaffEmployment.findOneAndUpdate(
    { staffId: staff._id },
    {
      $set: {
        restaurantId: rid,
        staffId: staff._id,
        designation: p.designation,
        employmentType: 'full_time',
        joinedOn: utcDay(2025, 4, 1),
        exitedOn: null,
        wageBasis: p.wageBasis,
        wageAmount: p.wageAmount,
        dutyStart: p.dutyStart,
        dutyEnd: p.dutyEnd,
        weeklyOff: p.weeklyOff,
        bankAccountNumber: p.bankAccountNumber,
        bankIfsc: p.bankIfsc,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  people.push({ staffId: staff._id, name: p.name, emp });
  console.log(`  person: ${p.name.padEnd(14)} ${p.wageBasis.padEnd(10)} ₹${p.wageAmount}  duty ${p.dutyStart}-${p.dutyEnd}  off=[${p.weeklyOff}]`);
}

// Attendance. The pay run reads LOCKED days only, so these are written locked.
const now = new Date();
const curY = now.getUTCFullYear();
const curM = now.getUTCMonth() + 1;
const prevM = curM === 1 ? 12 : curM - 1;
const prevY = curM === 1 ? curY - 1 : curY;

const months = [
  { y: prevY, m: prevM, upto: daysInMonth(prevY, prevM) },
  { y: curY, m: curM, upto: Math.max(1, now.getUTCDate() - 1) },
];

for (const { y, m, upto } of months) {
  await DailyAttendance.deleteMany({
    restaurantId: rid,
    date: { $gte: utcDay(y, m, 1), $lte: utcDay(y, m, upto) },
  });
  const docs = [];
  for (let d = 1; d <= upto; d += 1) {
    const date = utcDay(y, m, d);
    docs.push({
      restaurantId: rid,
      date,
      status: 'locked',
      lockedAt: new Date(),
      lockedBy: null,
      entries: entriesFor(date, people),
      editHistory: [{ at: new Date(), by: null, byName: 'seed-hr-demo', action: 'locked' }],
    });
  }
  await DailyAttendance.insertMany(docs);
  console.log(`  attendance: ${y}-${String(m).padStart(2, '0')}  ${upto} days, all locked`);
}

// C1 ledger — one approved advance so the pay run has something to recover.
await StaffAdjustment.deleteMany({ restaurantId: rid });
await StaffAdjustment.create({
  restaurantId: rid,
  staffId: people[0].staffId,
  kind: 'advance',
  amount: 5000,
  occurredAt: utcDay(prevY, prevM, 10),
  paymentMode: 'cash',
  note: 'Demo advance — recovered by the pay run',
  approval: { status: 'approved', by: null, byName: 'seed-hr-demo', at: new Date(), note: '' },
  recordedBy: { userId: null, name: 'seed-hr-demo', role: 'owner' },
});
await StaffAdjustment.create({
  restaurantId: rid,
  staffId: people[1].staffId,
  kind: 'incentive',
  amount: 1200,
  occurredAt: utcDay(prevY, prevM, 18),
  paymentMode: 'cash',
  note: 'Demo incentive — paid out by the pay run',
  approval: { status: 'approved', by: null, byName: 'seed-hr-demo', at: new Date(), note: '' },
  recordedBy: { userId: null, name: 'seed-hr-demo', role: 'owner' },
});
console.log('  ledger: ₹5000 advance (Demo Manager), ₹1200 incentive (Demo Cook), both approved');

console.log(`\ndone.
  restaurant : ${STORE_NAME}  [${rid}]
  sign in    : ${OWNER_EMAIL} / ${OWNER_PASSWORD}
  pay run    : compute ${prevY}-${String(prevM).padStart(2, '0')} — that month is fully locked`);

await mongoose.disconnect();
