
import mongoose from 'mongoose';
import ChotuGoal, {
  GOAL_TYPES,
  MAX_ACTIVE_GOALS,
} from '../../models/ChotuGoal.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TITLE_LENGTH = 80;

export class GoalServiceError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'GoalServiceError';
    this.statusCode = statusCode;
  }
}

function normalizeId(value, fieldName) {
  const id = String(value ?? '');

  if (!mongoose.isValidObjectId(id)) {
    throw new GoalServiceError(`Invalid ${fieldName}`);
  }

  return new mongoose.Types.ObjectId(id);
}

function validateDay(value, fieldName) {
  if (typeof value !== 'string' || !DAY.test(value)) {
    throw new GoalServiceError(`${fieldName} must use YYYY-MM-DD format`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new GoalServiceError(`${fieldName} is not a valid calendar day`);
  }

  return value;
}

function validateGoalInput(input, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new GoalServiceError('Goal data must be an object');
  }

  const result = {};

  if (!partial || Object.hasOwn(input, 'type')) {
    if (!GOAL_TYPES.includes(input.type)) {
      throw new GoalServiceError('Unsupported goal type');
    }

    result.type = input.type;
  }

  if (!partial || Object.hasOwn(input, 'title')) {
    if (typeof input.title !== 'string') {
      throw new GoalServiceError('Goal title is required');
    }

    const title = input.title.trim();

    if (!title || title.length > MAX_TITLE_LENGTH) {
      throw new GoalServiceError(
        `Goal title must be between 1 and ${MAX_TITLE_LENGTH} characters`,
      );
    }

    result.title = title;
  }

  if (!partial || Object.hasOwn(input, 'startDay')) {
    result.startDay = validateDay(input.startDay, 'startDay');
  }

  if (!partial || Object.hasOwn(input, 'endDay')) {
    result.endDay = validateDay(input.endDay, 'endDay');
  }

  if (
    result.startDay &&
    result.endDay &&
    result.startDay > result.endDay
  ) {
    throw new GoalServiceError('endDay must be on or after startDay');
  }

  if (Object.hasOwn(input, 'target')) {
    if (
      input.target !== null &&
      (!Number.isFinite(input.target) || input.target < 0)
    ) {
      throw new GoalServiceError('target must be a non-negative number or null');
    }

    result.target = input.target;
  } else if (!partial) {
    result.target = null;
  }

  if (Object.hasOwn(input, 'unit')) {
    if (input.unit !== null && typeof input.unit !== 'string') {
      throw new GoalServiceError('unit must be a string or null');
    }

    result.unit = input.unit?.trim() || null;
  } else if (!partial) {
    result.unit = null;
  }

  if (Object.hasOwn(input, 'params')) {
    if (
      !input.params ||
      typeof input.params !== 'object' ||
      Array.isArray(input.params)
    ) {
      throw new GoalServiceError('params must be an object');
    }

    result.params = input.params;
  } else if (!partial) {
    result.params = {};
  }

  // recomputeGoalProgress skips these silently, so they would sit at 0 forever.
  if (!partial && result.type === 'revenue' && !(result.target > 0)) {
    throw new GoalServiceError('A revenue goal needs a target above zero');
  }
  if (result.type === 'weak_period' && result.params) {
    const { weekday } = result.params;
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw new GoalServiceError('A weak-period goal needs a weekday (0-6, 0 = Sunday)');
    }
  }

  return result;
}

export function toGoalDto(goal) {
  return {
    id: String(goal._id),
    type: goal.type,
    title: goal.title,
    target: goal.target ?? null,
    unit: goal.unit ?? null,
    startDay: goal.startDay,
    endDay: goal.endDay,
    params: goal.params ?? {},
    progress: {
      value: goal.progress?.value ?? 0,
      pace: goal.progress?.pace ?? null,
      computedAt: goal.progress?.computedAt ?? null,
    },
    status: goal.status,
  };
}

export async function listGoals({ restaurantId }) {
  const rid = normalizeId(restaurantId, 'restaurantId');

  const goals = await ChotuGoal.find({ restaurantId: rid })
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  return goals.map(toGoalDto);
}


const creationLocks = new Map();

async function withRestaurantCreationLock(restaurantId, work) {
  const key = String(restaurantId);
  const previous = creationLocks.get(key) ?? Promise.resolve();

  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });

  creationLocks.set(key, current);

  await previous;

  try {
    return await work();
  } finally {
    release();

    if (creationLocks.get(key) === current) {
      creationLocks.delete(key);
    }
  }
}

export async function createGoal({ restaurantId, createdBy, ...input }) {
  const rid = normalizeId(restaurantId, 'restaurantId');
  const ownerId = normalizeId(createdBy, 'createdBy');
  const data = validateGoalInput(input);

  if (data.startDay > data.endDay) {
    throw new GoalServiceError('endDay must be on or after startDay');
  }

  return withRestaurantCreationLock(rid, async () => {
    const activeCount = await ChotuGoal.countDocuments({
      restaurantId: rid,
      status: 'active',
    });

    if (activeCount >= MAX_ACTIVE_GOALS) {
      throw new GoalServiceError(
        `A restaurant can have at most ${MAX_ACTIVE_GOALS} active goals`,
        409,
      );
    }

    const goal = await ChotuGoal.create({
      restaurantId: rid,
      createdBy: ownerId,
      ...data,
      status: 'active',
    });

    return toGoalDto(goal);
  });
}


export async function updateGoal({
  restaurantId,
  goalId,
  ...input
}) {
  const rid = normalizeId(restaurantId, 'restaurantId');
  const gid = normalizeId(goalId, 'goalId');
  const data = validateGoalInput(input, { partial: true });

  if (Object.keys(data).length === 0) {
    throw new GoalServiceError('No goal fields provided');
  }

  const existing = await ChotuGoal.findOne({
    _id: gid,
    restaurantId: rid,
    status: 'active',
  });

  if (!existing) return null;

  const nextStart = data.startDay ?? existing.startDay;
  const nextEnd = data.endDay ?? existing.endDay;

  if (nextStart > nextEnd) {
    throw new GoalServiceError('endDay must be on or after startDay');
  }

  Object.assign(existing, data);
  await existing.save();

  return toGoalDto(existing);
}

export async function archiveGoal({ restaurantId, goalId }) {
  const rid = normalizeId(restaurantId, 'restaurantId');
  const gid = normalizeId(goalId, 'goalId');

  const goal = await ChotuGoal.findOneAndUpdate(
    {
      _id: gid,
      restaurantId: rid,
      status: 'active',
    },
    { $set: { status: 'archived' } },
    { new: true, runValidators: true },
  ).lean();

  return goal ? toGoalDto(goal) : null;
}
