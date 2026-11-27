// Dashboard dish form: allergens as chips, a "may contain" note and nutrition
// (flags.allergensNutrition). Flag off, the form is exactly what it was: the
// free-text allergens box, and none of the new fields are sent.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })), get: vi.fn(() => Promise.resolve({ data: [] })) },
}));
import axios from '../../../api/axiosInstance.js';
import MenuItemDrawer from '../MenuItemDrawer.jsx';

const flags = { isCafe: false, isCafeOrQsr: false, isRestroLike: true, isCloudKitchen: false, canInventory: false, canFixedCombo: false };
const props = (restaurantFlags = {}) => ({
  open: true, restaurant: { _id: 'r1', segment: 'restro', settings: {}, flags: restaurantFlags },
  categories: ['Desserts'], items: [], preparations: [], flags, onClose: () => {}, onSaved: () => {},
  labels: { todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages' },
});
const brownie = { _id: 'm1', name: 'Brownie', category: 'Desserts', price: 200, isVeg: true, priceVariants: [],
  allergens: ['milk', 'Kiwi'], allergenNote: 'May contain nuts', nutrition: { calories: 410 } };
const save = () => fireEvent.submit(screen.getByRole('button', { name: /^save$/i }).closest('form'));

beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

describe('flag on', () => {
  it('opens the section for a dish that already has info, with its chips ticked', () => {
    render(<MenuItemDrawer {...props({ allergensNutrition: true })} mode="edit" item={brownie} />);
    expect(screen.getByRole('button', { name: 'Milk' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Egg' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Kiwi')).toBeTruthy();
    expect(screen.getByLabelText(/may contain/i)).toHaveValue('May contain nuts');
    expect(screen.getByLabelText(/energy/i)).toHaveValue(410);
    expect(screen.queryByLabelText(/comma-separated/i)).toBeNull();
  });

  it('saves the ticked allergens, the note and the nutrition', async () => {
    render(<MenuItemDrawer {...props({ allergensNutrition: true })} mode="edit" item={brownie} />);
    await userEvent.click(screen.getByRole('button', { name: 'Egg' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Kiwi' }));
    await userEvent.type(screen.getByLabelText('Other allergen'), 'Coconut{enter}');
    fireEvent.change(screen.getByLabelText(/protein/i), { target: { value: '5.5' } });
    save();
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    const body = axios.patch.mock.calls[0][1];
    expect(body.allergens).toEqual(['milk', 'egg', 'Coconut']);
    expect(body.allergenNote).toBe('May contain nuts');
    expect(body.nutrition).toMatchObject({ calories: 410, protein: '5.5' });
    expect(body.dishInfo).toBeUndefined();
  });

  it('typing a standard allergen into "Other" ticks its chip instead of adding a copy', async () => {
    render(<MenuItemDrawer {...props({ allergensNutrition: true })} mode="edit" item={brownie} />);
    await userEvent.type(screen.getByLabelText('Other allergen'), 'sesame{enter}');
    expect(screen.getByRole('button', { name: 'Sesame' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('flag off', () => {
  it('keeps the old free-text box and sends no note or nutrition', async () => {
    const user = userEvent.setup();
    render(<MenuItemDrawer {...props({})} mode="edit" item={brownie} />);
    expect(screen.queryByRole('button', { name: /allergens & nutrition/i })).toBeNull();
    save();
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    const body = axios.patch.mock.calls[0][1];
    expect(body.allergens).toEqual(['milk', 'Kiwi']);
    expect(body).not.toHaveProperty('nutrition');
    expect(body).not.toHaveProperty('allergenNote');
    expect(body.dishInfo).toBeUndefined();
    void user;
  });
});
