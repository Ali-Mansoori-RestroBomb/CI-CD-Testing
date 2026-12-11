// Two owner-side category fixes from the La Tinns menu list:
//  1. The customer app's category icons can be changed from the Menu page
//     (flags.categoryIcons): an icon button beside each category heading.
//  2. Adding a dish picks its category from the ones that already exist, or
//     adds a new one — instead of a free-text box whose suggestions were easy
//     to miss, where a typo ("Desert") silently made a new category.
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })), get: vi.fn(() => Promise.resolve({ data: [] })) },
}));
import axios from '../../../api/axiosInstance.js';
import CategorySection from '../CategorySection.jsx';
import MenuItemDrawer from '../MenuItemDrawer.jsx';

const items = [{ _id: 'a', name: 'Latte', category: 'Coffee', price: 150, isVeg: true, isAvailable: true, priceVariants: [] }];
const cardProps = {
  labels: { todaysSpecial: 'TS', chefSpecial: 'CS' }, deleteConfirmId: null,
  onEdit: () => {}, onDuplicate: () => {}, onDelete: () => {}, onToggle: () => {}, onReset: () => {},
};

describe('category icon on the Menu page', () => {
  it('has no icon button unless the store has the feature', () => {
    render(<CategorySection category="Coffee" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps} />);
    expect(screen.queryByRole('button', { name: /change icon/i })).toBeNull();
  });

  it("shows the current icon and saves the owner's pick", async () => {
    const onPick = vi.fn(() => Promise.resolve());
    render(<CategorySection category="Coffee" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps}
      iconProps={{ icons: {}, onPick }} />);
    const btn = screen.getByRole('button', { name: 'Change icon for Coffee' });
    expect(btn.querySelector('svg').getAttribute('data-icon')).toBe('coffee');
    await userEvent.click(btn);
    const dialog = screen.getByRole('dialog', { name: /icon for coffee/i });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tea' }));
    expect(onPick).toHaveBeenCalledWith('Coffee', 'tea');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('"Automatic" clears the pick back to the guess from the name', async () => {
    const onPick = vi.fn(() => Promise.resolve());
    render(<CategorySection category="Coffee" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps}
      iconProps={{ icons: { Coffee: 'cake' }, onPick }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change icon for Coffee' }));
    await userEvent.click(screen.getByRole('button', { name: /^automatic/i }));
    expect(onPick).toHaveBeenCalledWith('Coffee', null);
  });

  it('keeps the picker open with a message when saving fails', async () => {
    const onPick = vi.fn(() => Promise.reject(new Error('nope')));
    render(<CategorySection category="Coffee" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps}
      iconProps={{ icons: {}, onPick }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change icon for Coffee' }));
    await userEvent.click(screen.getByRole('button', { name: 'Tea' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('the heading still collapses the section', async () => {
    const onToggleCollapse = vi.fn();
    render(<CategorySection category="Coffee" items={items} collapsed={false} onToggleCollapse={onToggleCollapse} cardProps={cardProps}
      iconProps={{ icons: {}, onPick: vi.fn() }} />);
    await userEvent.click(screen.getByRole('button', { name: /^coffee/i }));
    expect(onToggleCollapse).toHaveBeenCalledWith('Coffee');
  });
});

const flags = { isCafe: false, isCafeOrQsr: false, isRestroLike: true, isCloudKitchen: false, canInventory: false, canFixedCombo: false };
const drawerProps = {
  open: true, restaurant: { _id: 'r1', segment: 'restro', settings: {} }, items: [], preparations: [],
  labels: { todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages' },
  flags, onClose: () => {},
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(screen.getByRole('button', { name: /^(save|add item|add)$/i }).closest('form'));

describe('choosing a category when adding a dish', () => {
  beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

  it('offers the existing categories in a selector, plus "New category"', () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={['Desserts', 'Coffee']} onSaved={() => {}} />);
    const select = screen.getByLabelText('Category');
    expect(select.tagName).toBe('SELECT');
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Choose a category', 'Coffee', 'Desserts', '+ New category']);
  });

  it('saves the chosen existing category', async () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={['Desserts', 'Coffee']} onSaved={() => {}} />);
    fill('Category', 'Coffee');
    fill(/^name/i, 'Latte');
    fill(/^price/i, '150');
    submit();
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].category).toBe('Coffee');
  });

  it('"+ New category" opens a name box, and a new name is saved as typed', async () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={['Desserts']} onSaved={() => {}} />);
    fill('Category', '__new__');
    fill('New category name', '  Sizzlers ');
    fill(/^name/i, 'Paneer Sizzler');
    fill(/^price/i, '349');
    submit();
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].category).toBe('Sizzlers');
  });

  it('a "new" name that matches an existing category uses the existing one, so no near-duplicate is made', async () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={['Desserts']} onSaved={() => {}} />);
    fill('Category', '__new__');
    fill('New category name', 'desserts');
    fill(/^name/i, 'Brownie');
    fill(/^price/i, '200');
    submit();
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].category).toBe('Desserts');
  });

  it('"Back to list" returns to the selector', async () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={['Desserts']} onSaved={() => {}} />);
    fill('Category', '__new__');
    await userEvent.click(screen.getByRole('button', { name: /back to list/i }));
    expect(screen.getByLabelText('Category').tagName).toBe('SELECT');
  });

  it('with no categories yet (first dish), goes straight to the name box', () => {
    render(<MenuItemDrawer {...drawerProps} mode="create" item={null} categories={[]} onSaved={() => {}} />);
    expect(screen.getByLabelText('New category name').tagName).toBe('INPUT');
  });

  it("editing a dish preselects its category", () => {
    const item = { _id: 'm1', name: 'Latte', category: 'Coffee', price: 150, isVeg: true, priceVariants: [] };
    render(<MenuItemDrawer {...drawerProps} mode="edit" item={item} categories={['Coffee', 'Tea']} onSaved={() => {}} />);
    expect(screen.getByLabelText('Category').value).toBe('Coffee');
  });
});
