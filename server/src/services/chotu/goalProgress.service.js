import mongoose from 'mongoose';
import ChotuGoal from '../../models/ChotuGoal.js';
import Order from '../../models/Order.js';
import Restaurant from '../../models/Restaurant.js';
import { businessWindow } from '../../utils/businessWindow.js';

const COMPLETED_ORDER_STATUSES = ['served', 'delivered'];
const DEFAULT_LOOKBACK_DAYS = 90;

function businessDateKey(date, timezone, businessDayStart = '00:00') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );

  const [startHour, startMinute] = String(businessDayStart)
    .split(':')
    .map(Number);

  const cutoff =
    (Number.isFinite(startHour) ? startHour * 60 : 0) +
    (Number.isFinite(startMinute) ? startMinute : 0);

  const beforeBusinessDay =
    Number(values.hour) * 60 + Number(values.minute) < cutoff;

  return new Date(Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day) - (beforeBusinessDay ? 1 : 0),
  )).toISOString().slice(0, 10);
}

function daysBetweenInclusive(start, end) {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);

  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;

  return Math.floor((b - a) / 86400000) + 1;
}

function addDays(day, amount) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function orderCustomerKey(order) {
  if (order.customerId) {
    return `id:${String(order.customerId)}`;
  }

  const phone = String(order.customerPhone || '').replace(/\D/g, '');

  // Never merge customers using only a partial phone number.
  if (phone.length >= 10) return `phone:${phone.slice(-10)}`;

  return null;
}

function orderDate(order) {
  return order.tokenMintedAt || order.payment?.paidAt || order.createdAt;
}

function isEligibleOrder(order) {
  return (
    COMPLETED_ORDER_STATUSES.includes(order.status) &&
    order.internal?.isInternal !== true &&
    order.payment?.status === 'paid'
  );
}

function weekdayNumber(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 6) {
    return value;
  }

  if (typeof value !== 'string') return null;

  const days = [
    'sunday', 'monday', 'tuesday', 'wednesday',
    'thursday', 'friday', 'saturday',
  ];

  const index = days.indexOf(value.trim().toLowerCase());
  return index === -1 ? null : index;
}

function mondayOfWeek(day) {
  const date = new Date(`${day}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function orderDateFilter(start, end) {
  return {
    $or: [
      {
        tokenMintedAt: { $gte: start, $lt: end },
      },
      {
        tokenMintedAt: null,
        'payment.paidAt': { $gte: start, $lt: end },
      },
    ],
  };
}

async function loadEligibleOrders(restaurantId, start, end) {
  if (!(end > start)) return [];

  return Order.find({
    restaurantId: new mongoose.Types.ObjectId(String(restaurantId)),
    status: { $in: COMPLETED_ORDER_STATUSES },
    'internal.isInternal': { $ne: true },
    'payment.status': 'paid',
    ...orderDateFilter(start, end),
  })
    .select(
      'total customerId customerPhone tokenMintedAt payment.paidAt createdAt status internal payment',
    )
    .lean();
}

async function recomputeRevenue(goal, restaurant, restaurantId, today) {
  const window = businessWindow(
    restaurant,
    goal.startDay,
    goal.endDay,
  );

  if (!window?.start || !window?.end) return false;

  const queryEnd = new Date(
    Math.min(window.end.getTime(), Date.now()),
  );

  const orders = await loadEligibleOrders(
    restaurantId,
    window.start,
    queryEnd,
  );

  const revenue = orders.reduce(
    (sum, order) => sum + (Number(order.total) || 0),
    0,
  );

  const target = Number(goal.target);
  if (!Number.isFinite(target) || target <= 0) return false;

  const remaining = Math.max(0, target - revenue);
  const remainingDays =
    goal.endDay < today
      ? 0
      : daysBetweenInclusive(today, goal.endDay);

  const pace = remainingDays > 0 ? remaining / remainingDays : 0;
  const reached = revenue >= target;

  await ChotuGoal.updateOne(
    { _id: goal._id, restaurantId, status: 'active' },
    {
      $set: {
        'progress.value': revenue,
        'progress.pace': pace,
        'progress.computedAt': new Date(),
        ...(reached ? { status: 'done' } : {}),
      },
    },
  );

  return true;
}

async function recomputeWeakPeriod(goal, restaurant, restaurantId, today) {
  const params = goal.params || {};
  const weekday = weekdayNumber(params.weekday ?? params.dayOfWeek);
  const baseline = Number(
    params.baselineRevenue ?? params.baseline ?? goal.target,
  );

  if (
    weekday === null ||
    !Number.isFinite(baseline) ||
    baseline < 0
  ) {
    return false;
  }

  const window = businessWindow(
    restaurant,
    goal.startDay,
    goal.endDay,
  );

  if (!window?.start || !window?.end) return false;

  const queryEnd = new Date(
    Math.min(window.end.getTime(), Date.now()),
  );

  const orders = await loadEligibleOrders(
    restaurantId,
    window.start,
    queryEnd,
  );

  const salesByDay = new Map();

  for (const order of orders) {
    const date = orderDate(order);
    if (!date) continue;

    const key = businessDateKey(
      new Date(date),
      restaurant.settings?.timezone,
      restaurant.settings?.businessDayStart || '00:00',
    );

    salesByDay.set(
      key,
      (salesByDay.get(key) || 0) + (Number(order.total) || 0),
    );
  }

  const salesByWeek = new Map();
  const lastDay = goal.endDay < today ? goal.endDay : today;

  for (
    let day = goal.startDay;
    day <= lastDay;
    day = addDays(day, 1)
  ) {
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== weekday) {
      continue;
    }

    const week = mondayOfWeek(day);
    salesByWeek.set(
      week,
      (salesByWeek.get(week) || 0) + (salesByDay.get(day) || 0),
    );
  }

  // Count only weeks in which the selected weekday has occurred.
  const improvedWeeks = [...salesByWeek.values()]
    .filter((sales) => sales > baseline)
    .length;

  await ChotuGoal.updateOne(
    { _id: goal._id, restaurantId, status: 'active' },
    {
      $set: {
        'progress.value': improvedWeeks,
        'progress.pace': null,
        'progress.computedAt': new Date(),
      },
    },
  );

  return true;
}

async function recomputeRegulars(goal, restaurant, restaurantId, today) {
  const lookback = Number(goal.params?.lookbackDays);
  const lookbackDays =
    Number.isInteger(lookback) && lookback > 0 && lookback <= 365
      ? lookback
      : DEFAULT_LOOKBACK_DAYS;

  const historyStartDay = addDays(goal.startDay, -lookbackDays);

  const historyWindow = businessWindow(
    restaurant,
    historyStartDay,
    goal.startDay,
  );

  const goalWindow = businessWindow(
    restaurant,
    goal.startDay,
    goal.endDay,
  );

  if (
    !historyWindow?.start ||
    !historyWindow?.end ||
    !goalWindow?.start ||
    !goalWindow?.end
  ) {
    return false;
  }

  const queryEnd = new Date(
    Math.min(goalWindow.end.getTime(), Date.now()),
  );

  const [historyOrders, periodOrders] = await Promise.all([
    loadEligibleOrders(restaurantId, historyWindow.start, historyWindow.end),
    loadEligibleOrders(restaurantId, goalWindow.start, queryEnd),
  ]);

  const visits = new Map();

  for (const order of historyOrders) {
    const key = orderCustomerKey(order);
    const date = orderDate(order);

    if (!key || !date) continue;

    const day = businessDateKey(
      new Date(date),
      restaurant.settings?.timezone,
      restaurant.settings?.businessDayStart || '00:00',
    );

    if (!visits.has(key)) visits.set(key, new Set());
    visits.get(key).add(day);
  }

  const returned = new Set();

  for (const order of periodOrders) {
    const key = orderCustomerKey(order);
    if (key) returned.add(key);
  }

  let atRiskReturned = 0;

  for (const [key, visitSet] of visits) {
    const days = [...visitSet].sort();

    // At least two historical visits are needed to estimate visit cadence.
    if (days.length < 2) continue;

    const gaps = [];

    for (let index = 1; index < days.length; index += 1) {
      const gap = daysBetweenInclusive(days[index - 1], days[index]) - 1;
      if (gap > 0) gaps.push(gap);
    }

    if (!gaps.length) continue;

    const averageGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    const daysSinceLastVisit =
      daysBetweenInclusive(days[days.length - 1], goal.startDay) - 1;

    if (daysSinceLastVisit >= averageGap && returned.has(key)) {
      atRiskReturned += 1;
    }
  }

  await ChotuGoal.updateOne(
    { _id: goal._id, restaurantId, status: 'active' },
    {
      $set: {
        'progress.value': atRiskReturned,
        'progress.pace': null,
        'progress.computedAt': new Date(),
      },
    },
  );

  return true;
}

export async function recomputeGoalProgress(restaurantId) {
  if (!mongoose.isValidObjectId(restaurantId)) {
    throw new Error('Invalid restaurantId');
  }

  const restaurant = await Restaurant.findById(restaurantId)
    .select('settings.timezone settings.businessDayStart')
    .lean();

  if (!restaurant) return { processed: 0 };

  const goals = await ChotuGoal.find({
    restaurantId,
    status: 'active',
  }).lean();

  const today = businessDateKey(
    new Date(),
    restaurant.settings?.timezone,
    restaurant.settings?.businessDayStart || '00:00',
  );

  let processed = 0;

  for (const goal of goals) {
    if (goal.type === 'custom') continue;

    if (
      !goal.startDay ||
      !goal.endDay ||
      goal.startDay > goal.endDay ||
      goal.startDay > today
    ) {
      continue;
    }

    let updated = false;

    if (goal.type === 'revenue') {
      updated = await recomputeRevenue(
        goal,
        restaurant,
        restaurantId,
        today,
      );
    } else if (goal.type === 'weak_period') {
      updated = await recomputeWeakPeriod(
        goal,
        restaurant,
        restaurantId,
        today,
      );
    } else if (goal.type === 'regulars') {
      updated = await recomputeRegulars(
        goal,
        restaurant,
        restaurantId,
        today,
      );
    }

    if (updated) processed += 1;
  }

  return { processed };
}
