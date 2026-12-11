import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { servedOrderIds: [] } })) } }));
import axios from '../../../api/axiosInstance.js';
import { markItemsServed } from '../../../api/orders.js';

describe('markItemsServed api', () => {
  it('posts entries to the serve endpoint', async () => {
    await markItemsServed('r1', [{ orderId: 'o1', itemIndex: 0 }]);
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/mark-items-served', { entries: [{ orderId: 'o1', itemIndex: 0 }] });
  });
});
