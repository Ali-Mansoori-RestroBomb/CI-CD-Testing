/**
 * Task 13: Guards for stockMutator + notification services.
 *
 * email.service.js — no per-order entry point (all functions accept credentials /
 * invoices, not an `order` object). Guard not applicable.
 *
 * whatsapp.service.js — sendOrderWhatsApp receives individual fields extracted
 * from an order (phone, restaurantName, orderNumber, status) rather than the
 * order object itself, so `dataOrigin` is not available in its signature.
 * Guard not applicable.
 *
 * stockMutator.service.js — updateIngredientStock already has a `meta` parameter.
 * When meta.dataOrigin.kind !== 'native', the recomputeAvailability step (and the
 * subsequent socket emit + aggregator sync) must be skipped so that importing
 * historical orders doesn't flip menu-item availability.
 * Observable proxy: recomputeAvailability calls Recipe.find internally — we assert
 * it is/isn't called depending on dataOrigin.
 */

import { vi, test, expect, beforeEach } from 'vitest';

// vi.mock factories are hoisted — no outer variables allowed inside them.
vi.mock('../../models/Ingredient.js', () => ({
  default: {
    find: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    }),
    bulkWrite: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../models/Recipe.js', () => ({
  default: { find: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }) },
}));

vi.mock('../../models/MenuItem.js', () => ({
  default: {
    find: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    }),
    bulkWrite: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../models/StockLog.js', () => ({
  default: { insertMany: vi.fn().mockResolvedValue([]) },
}));

vi.mock('../../models/Restaurant.js', () => ({
  default: {
    findById: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({ flags: { unifiedInventory: true } }),
      }),
    }),
  },
}));

vi.mock('../../sockets/io.js', () => ({
  getIO: vi.fn().mockReturnValue(null),
}));

// Import after mocks
import { updateIngredientStock } from '../stockMutator.service.js';
import Recipe from '../../models/Recipe.js';
import Ingredient from '../../models/Ingredient.js';

beforeEach(() => {
  vi.clearAllMocks();
  // Re-apply defaults after clearAllMocks resets mock implementations
  Recipe.find.mockReturnValue({ lean: vi.fn().mockResolvedValue([]) });
  Ingredient.bulkWrite.mockResolvedValue({});
  Ingredient.find.mockReturnValue({
    select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
  });
});

// Valid 24-hex-char ObjectIds
const RID = '664111111111111111111111';

const singleUpdate = [
  { ingredientId: '664111111111111111111112', delta: -1 },
];

test('updateIngredientStock skips recomputeAvailability (Recipe.find) for petpooja origin', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
    dataOrigin: { kind: 'petpooja' },
  });
  // recomputeAvailability calls Recipe.find — must NOT be reached for imports
  expect(Recipe.find).not.toHaveBeenCalled();
});

test('updateIngredientStock skips recomputeAvailability (Recipe.find) for tmbill origin', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
    dataOrigin: { kind: 'tmbill' },
  });
  expect(Recipe.find).not.toHaveBeenCalled();
});

test('updateIngredientStock skips recomputeAvailability (Recipe.find) for dotpe origin', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
    dataOrigin: { kind: 'dotpe' },
  });
  expect(Recipe.find).not.toHaveBeenCalled();
});

test('updateIngredientStock calls recomputeAvailability (Recipe.find) for native origin', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
    dataOrigin: { kind: 'native' },
  });
  // recomputeAvailability was reached and called Recipe.find
  expect(Recipe.find).toHaveBeenCalled();
});

test('updateIngredientStock calls recomputeAvailability (Recipe.find) when no dataOrigin set (legacy rows)', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
  });
  expect(Recipe.find).toHaveBeenCalled();
});

test('updateIngredientStock still writes ingredient stock for imported rows (bulkWrite runs)', async () => {
  await updateIngredientStock(RID, singleUpdate, {
    source: 'order',
    dataOrigin: { kind: 'dotpe' },
  });
  // Stock write must still happen — we want to record historical data
  expect(Ingredient.bulkWrite).toHaveBeenCalled();
  // But availability recompute must NOT run
  expect(Recipe.find).not.toHaveBeenCalled();
});
