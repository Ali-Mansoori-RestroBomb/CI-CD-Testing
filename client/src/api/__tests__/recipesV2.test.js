import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), put: vi.fn(() => Promise.resolve({ data: {} })), delete: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import * as api from '../recipesV2.js';

describe('recipesV2 api client', () => {
  beforeEach(() => { axios.get.mockClear(); axios.put.mockClear(); axios.delete.mockClear(); });

  it('listRecipes GETs the recipes list', async () => {
    await api.listRecipes('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes');
  });

  it('getRecipe GETs with an encoded match in the path when the label contains spaces and slashes', async () => {
    // Without encodeURIComponent, a slash would split into extra path segments
    // and the route would not match. This test catches that regression.
    await api.getRecipe('r1', 'option', 'Extra cheese/large');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/option/Extra%20cheese%2Flarge');
  });

  it('getRecipe uses the - sentinel for an empty match (bill scope)', async () => {
    // A bill rule's match is the empty string, which cannot ride in a path
    // segment. The client must send `-`, and the server reads it as empty.
    await api.getRecipe('r1', 'bill', '');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/bill/-');
  });

  it('getRecipe uses the - sentinel when match is null or undefined', async () => {
    await api.getRecipe('r1', 'bill', null);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/bill/-');
    axios.get.mockClear();
    await api.getRecipe('r1', 'bill', undefined);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/bill/-');
  });

  it('saveRecipe PUTs to the encoded path with the body', async () => {
    const body = { lines: [{ ingredientId: 'ing1', qty: 0.02, unit: 'kg' }] };
    await api.saveRecipe('r1', 'option', 'Extra cheese/large', body);
    expect(axios.put).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/option/Extra%20cheese%2Flarge', body);
  });

  it('saveRecipe uses the - sentinel for an empty match', async () => {
    const body = { lines: [] };
    await api.saveRecipe('r1', 'bill', '', body);
    expect(axios.put).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/bill/-', body);
  });

  it('deleteRecipe DELETEs the encoded path', async () => {
    await api.deleteRecipe('r1', 'option', 'Extra cheese/large');
    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/option/Extra%20cheese%2Flarge');
  });

  it('deleteRecipe uses the - sentinel for an empty match', async () => {
    await api.deleteRecipe('r1', 'bill', '');
    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/recipes/bill/-');
  });
});
