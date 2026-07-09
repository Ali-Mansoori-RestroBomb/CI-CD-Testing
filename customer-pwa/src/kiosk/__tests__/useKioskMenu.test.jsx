/**
 * Vitest: useKioskMenu — fetches the public menu and groups it for the kiosk
 * flow.
 * - groups items by `category` into an ordered `categories` list +
 *   `itemsByCategory` map
 * - filters out items with `isAvailable === false`
 * - exposes a loading -> loaded transition and surfaces fetch errors
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../api.js', () => ({
  getPublicMenu: vi.fn(),
}));

import { getPublicMenu } from '../../api.js';
import { useKioskMenu } from '../useKioskMenu.js';

describe('useKioskMenu', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('groups items by category and filters unavailable items', async () => {
    getPublicMenu.mockResolvedValue({
      items: [
        { _id: '1', name: 'Samosa', category: 'Starters', isAvailable: true },
        { _id: '2', name: 'Spring Roll', category: 'Starters', isAvailable: false },
        { _id: '3', name: 'Butter Chicken', category: 'Mains', isAvailable: true },
        { _id: '4', name: 'Gulab Jamun', category: 'Desserts' }, // isAvailable undefined -> treated as available
      ],
    });

    const { result } = renderHook(() => useKioskMenu('rest1', 'table-token'));

    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeNull();
    expect(result.current.categories).toEqual(['Starters', 'Mains', 'Desserts']);
    expect(result.current.itemsByCategory.Starters).toHaveLength(1);
    expect(result.current.itemsByCategory.Starters[0].name).toBe('Samosa');
    expect(result.current.itemsByCategory.Mains[0].name).toBe('Butter Chicken');
    expect(result.current.itemsByCategory.Desserts[0].name).toBe('Gulab Jamun');
    expect(getPublicMenu).toHaveBeenCalledWith('rest1');
  });

  it('filters out slot-restricted items (availableNow === false)', async () => {
    getPublicMenu.mockResolvedValue({
      items: [
        // Breakfast-only dish shown at dinner: still isAvailable, but not available now.
        { _id: '1', name: 'Poha', category: 'Breakfast', isAvailable: true, availableNow: false },
        { _id: '2', name: 'Paneer Tikka', category: 'Starters', isAvailable: true, availableNow: true },
      ],
    });

    const { result } = renderHook(() => useKioskMenu('rest1', 'table-token'));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.categories).toEqual(['Starters']);
    expect(result.current.itemsByCategory.Breakfast).toBeUndefined();
    expect(result.current.itemsByCategory.Starters).toHaveLength(1);
    expect(result.current.itemsByCategory.Starters[0].name).toBe('Paneer Tikka');
  });

  it('surfaces fetch errors', async () => {
    getPublicMenu.mockRejectedValue(new Error('network down'));

    const { result } = renderHook(() => useKioskMenu('rest1', 'table-token'));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeTruthy();
    expect(result.current.categories).toEqual([]);
    expect(result.current.itemsByCategory).toEqual({});
  });
});
