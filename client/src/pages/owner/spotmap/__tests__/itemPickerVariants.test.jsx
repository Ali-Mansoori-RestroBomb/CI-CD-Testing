// client/src/pages/owner/spotmap/__tests__/itemPickerVariants.test.jsx
// TDD tests for variant + add-on picker in OrderScreen / ItemPickerSheet
// Run: cd client && npx vitest run src/pages/owner/spotmap/__tests__/itemPickerVariants.test.jsx
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 5 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RID = 'r1';

// Item with non-zone portion variants + one modifier group
const ITEM_VARIANTS = {
  _id: 'iv1',
  name: 'Omelette',
  price: 80,
  category: 'Breakfast',
  isVeg: true,
  variantType: 'portion',
  priceVariants: [
    { key: 'quarter', label: 'Quarter', price: 80 },
    { key: 'half',    label: 'Half',    price: 120 },
    { key: 'full',    label: 'Full',    price: 160 },
  ],
  modifierGroups: [
    {
      id: 'g1',
      name: 'Spice Level',
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 'sp1', label: 'Mild',   priceAdjust: 0 },
        { id: 'sp2', label: 'Medium', priceAdjust: 0 },
        { id: 'sp3', label: 'Spicy',  priceAdjust: 10 },
      ],
    },
    {
      id: 'g2',
      name: 'Add-ons',
      required: false,
      min: 0,
      max: 2,
      options: [
        { id: 'ad1', label: 'Cheese', priceAdjust: 20 },
        { id: 'ad2', label: 'Butter', priceAdjust: 15 },
      ],
    },
  ],
};

// Item with only modifiers (no non-zone variants)
const ITEM_MODS_ONLY = {
  _id: 'im1',
  name: 'Chai',
  price: 30,
  category: 'Beverages',
  isVeg: true,
  modifierGroups: [
    {
      id: 'mg1',
      name: 'Sugar',
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 's1', label: 'Less Sugar',   priceAdjust: 0 },
        { id: 's2', label: 'Normal Sugar', priceAdjust: 0 },
        { id: 's3', label: 'Extra Sugar',  priceAdjust: 5 },
      ],
    },
  ],
};

// Simple item (no variants, no modifiers)
const ITEM_SIMPLE = {
  _id: 'is1',
  name: 'Bread',
  price: 20,
  category: 'Breakfast',
  isVeg: true,
};

// Zone item with modifiers (AC/non-AC) — variant picker should NOT show
const ITEM_ZONE_WITH_MODS = {
  _id: 'iz1',
  name: 'Coffee',
  price: 100,
  category: 'Beverages',
  isVeg: true,
  variantType: 'zone',
  priceVariants: [
    { key: 'ac',     label: 'AC',     price: 120 },
    { key: 'non_ac', label: 'Non-AC', price: 100 },
  ],
  modifierGroups: [
    {
      id: 'zg1',
      name: 'Milk',
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 'zm1', label: 'Full Fat',  priceAdjust: 0 },
        { id: 'zm2', label: 'Skimmed',   priceAdjust: 10 },
      ],
    },
  ],
};

// Legacy zone item: ac/non_ac keys but NO explicit variantType field, WITH modifiers.
// This exercises the key-heuristic path in isZoneMenuItem / isZoneItem.
const ITEM_LEGACY_ZONE_WITH_MODS = {
  _id: 'ilz1',
  name: 'Masala Chai',
  price: 50,
  category: 'Beverages',
  isVeg: true,
  // variantType intentionally absent — legacy data shape
  priceVariants: [
    { key: 'ac',     label: 'AC',     price: 70 },
    { key: 'non_ac', label: 'Non-AC', price: 50 },
  ],
  modifierGroups: [
    {
      id: 'lg1',
      name: 'Sweetness',
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 'ls1', label: 'Less',  priceAdjust: 0 },
        { id: 'ls2', label: 'Extra', priceAdjust: 15 },
      ],
    },
  ],
};

const MENU = [ITEM_VARIANTS, ITEM_MODS_ONLY, ITEM_SIMPLE, ITEM_ZONE_WITH_MODS, ITEM_LEGACY_ZONE_WITH_MODS];
const TARGET_SPOT = { tableId: 't1', label: 'Spot 1', isAc: true }; // AC spot
const TARGET_COUNTER = { label: 'Counter' };

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RID}
      menu={MENU}
      favorites={[]}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={TARGET_SPOT}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

// ─── Picker opens ──────────────────────────────────────────────────────────────

describe('ItemPickerSheet — opens when needed', () => {
  beforeEach(() => axios.post.mockClear());

  it('tapping an item with portion variants opens the picker sheet (dialog)', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all')); // switch to All category
    fireEvent.click(screen.getByText('Omelette'));
    // Picker dialog should appear
    expect(screen.getByRole('dialog', { name: /omelette/i })).toBeTruthy();
  });

  it('picker shows the size variant pills', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });
    expect(within(dialog).getByText('Quarter')).toBeTruthy();
    expect(within(dialog).getByText('Half')).toBeTruthy();
    expect(within(dialog).getByText('Full')).toBeTruthy();
  });

  it('picker shows modifier group options', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });
    expect(within(dialog).getByText('Mild')).toBeTruthy();
    expect(within(dialog).getByText('Medium')).toBeTruthy();
    expect(within(dialog).getByText('Spicy')).toBeTruthy();
    // Optional group add-ons
    expect(within(dialog).getByText('Cheese')).toBeTruthy();
  });

  it('tapping an item with only modifiers (no variants) opens the picker', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Chai'));
    expect(screen.getByRole('dialog', { name: /chai/i })).toBeTruthy();
    // Should NOT show a "Choose size" section
    expect(screen.queryByText(/choose size/i)).toBeNull();
  });

  it('tapping a simple item (no variants, no modifiers) does NOT open picker', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Bread'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ─── Add button validation ─────────────────────────────────────────────────────

describe('ItemPickerSheet — required group validation', () => {
  it('Add button is disabled (or shows hint) until required groups are satisfied', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });
    // Before selecting Spice Level (required group), Add button should be disabled
    const addBtn = within(dialog).getByRole('button', { name: /add/i });
    expect(addBtn.disabled).toBe(true);
  });

  it('Add button enables after selecting required modifier', () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });
    // Select Mild (required group satisfied)
    fireEvent.click(within(dialog).getByText('Mild'));
    const addBtn = within(dialog).getByRole('button', { name: /add/i });
    expect(addBtn.disabled).toBe(false);
  });
});

// ─── Cart line shape ───────────────────────────────────────────────────────────

describe('ItemPickerSheet — cart line shape after Add', () => {
  beforeEach(() => axios.post.mockClear());

  it('after Add, cart line has variantPrice, selectedModifiers, and modifierTotal', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });

    // Select "Full" (₹160)
    fireEvent.click(within(dialog).getByText('Full'));
    // Select "Spicy" (required, +₹10)
    fireEvent.click(within(dialog).getByText('Spicy'));
    // Add
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));

    // Dialog should close
    expect(screen.queryByRole('dialog', { name: /omelette/i })).toBeNull();

    // Now punch to inspect payload
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());

    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'iv1');
    expect(line).toBeTruthy();
    // Price must be variant price ONLY (not inclusive of modifiers)
    expect(line.price).toBe(160);
    // selectedModifiers sent with only modifierGroupId + optionId
    expect(line.selectedModifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ modifierGroupId: 'g1', optionId: 'sp3' }),
      ])
    );
    // modifierTotal must NOT be in payload (server computes it)
    expect(line.modifierTotal).toBeUndefined();
    // variantKey sent
    expect(line.variantKey).toBe('full');
  });

  it('cart total includes modifier cost in display', async () => {
    renderOS();
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Omelette'));
    const dialog = screen.getByRole('dialog', { name: /omelette/i });

    // Choose Half (₹120) + Cheese (+₹20) + Spicy (+₹10)
    fireEvent.click(within(dialog).getByText('Half'));
    fireEvent.click(within(dialog).getByText('Spicy'));
    fireEvent.click(within(dialog).getByText('Cheese'));
    // Both optional add-on Cheese (g2) and required Spicy (g1) are selected
    // Check live total in dialog: 120 + 10 + 20 = 150
    // (appears in both the total display and the Add button label)
    expect(within(dialog).getAllByText(/₹150/).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));

    // Cart sidebar total should show ₹150 (120 + 30 modifiers)
    const cartSidebar = screen.getByTestId('cart-sidebar');
    expect(within(cartSidebar).getAllByText(/₹150/).length).toBeGreaterThan(0);
  });

  it('picker line has unique lineId so two adds of the same item create separate lines', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    fireEvent.click(screen.getByTestId('chip-all'));
    const itemPane = screen.getByTestId('item-pane');

    // First add: Quarter + Mild — click within item pane to avoid cart-row ambiguity
    fireEvent.click(within(itemPane).getByText('Omelette'));
    let dialog = screen.getByRole('dialog', { name: /omelette/i });
    fireEvent.click(within(dialog).getByText('Quarter'));
    fireEvent.click(within(dialog).getByText('Mild'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));

    // Second add: Full + Spicy — click within item pane again (cart now has Omelette row)
    fireEvent.click(within(itemPane).getByText('Omelette'));
    dialog = screen.getByRole('dialog', { name: /omelette/i });
    fireEvent.click(within(dialog).getByText('Full'));
    fireEvent.click(within(dialog).getByText('Spicy'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));

    // Punch and verify two separate lines
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const lines = payload.items.filter((i) => i.menuItemId === 'iv1');
    expect(lines.length).toBe(2);
    expect(lines[0].price).toBe(80);  // Quarter
    expect(lines[1].price).toBe(160); // Full
  });

  it('simple item still adds directly without opening picker', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Bread'));
    // No dialog
    expect(screen.queryByRole('dialog')).toBeNull();
    // Should be in cart
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[0][1];
    expect(payload.items).toContainEqual(
      expect.objectContaining({ menuItemId: 'is1', price: 20 })
    );
  });
});

// ─── Zone item with modifiers ──────────────────────────────────────────────────

describe('ItemPickerSheet — zone item with modifiers', () => {
  beforeEach(() => axios.post.mockClear());

  it('zone item with modifiers opens picker but does NOT show variant size pills', () => {
    renderOS({ target: TARGET_SPOT }); // isAc: true → zone = 'ac'
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Coffee'));
    const dialog = screen.getByRole('dialog', { name: /coffee/i });
    // Should NOT show a variant picker (zone auto-picked)
    expect(within(dialog).queryByText(/choose size/i)).toBeNull();
    // Should show modifier group
    expect(within(dialog).getByText('Full Fat')).toBeTruthy();
    expect(within(dialog).getByText('Skimmed')).toBeTruthy();
  });

  it('zone item punch uses zone price (AC=120) not base price', async () => {
    const onPunched = vi.fn();
    renderOS({ target: TARGET_SPOT, onPunched }); // AC spot
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Coffee'));
    const dialog = screen.getByRole('dialog', { name: /coffee/i });
    // Select milk option (required)
    fireEvent.click(within(dialog).getByText('Full Fat'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[0][1];
    const line = payload.items.find((i) => i.menuItemId === 'iz1');
    // AC zone price = 120 (NOT base 100), variantKey = 'ac'
    expect(line.price).toBe(120);
    expect(line.variantKey).toBe('ac');
  });
});

// ─── Legacy zone item (no explicit variantType) ───────────────────────────────

describe('ItemPickerSheet — legacy zone item (ac/non_ac keys, no variantType field)', () => {
  beforeEach(() => axios.post.mockClear());

  it('opens picker (has modifiers) but does NOT show variant size pills', () => {
    renderOS({ target: TARGET_SPOT }); // isAc: true
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Masala Chai'));
    const dialog = screen.getByRole('dialog', { name: /masala chai/i });
    // No "Choose size" section — zone auto-picked
    expect(within(dialog).queryByText(/choose size/i)).toBeNull();
    // Modifier group IS shown
    expect(within(dialog).getByText('Less')).toBeTruthy();
    expect(within(dialog).getByText('Extra')).toBeTruthy();
  });

  it('punch uses AC zone price (70) and emits variantKey=ac', async () => {
    const onPunched = vi.fn();
    renderOS({ target: TARGET_SPOT, onPunched }); // AC spot
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Masala Chai'));
    const dialog = screen.getByRole('dialog', { name: /masala chai/i });
    // Select required modifier
    fireEvent.click(within(dialog).getByText('Less'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'ilz1');
    // Zone price = AC (70); bare variant price in punch payload
    expect(line.price).toBe(70);
    expect(line.variantKey).toBe('ac');
  });

  it('punch uses non-AC zone price (50) and emits variantKey=non_ac on a non-AC spot', async () => {
    const onPunched = vi.fn();
    renderOS({ target: { tableId: 't2', label: 'Spot 2', isAc: false }, onPunched });
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Masala Chai'));
    const dialog = screen.getByRole('dialog', { name: /masala chai/i });
    fireEvent.click(within(dialog).getByText('Less'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'ilz1');
    expect(line.price).toBe(50);
    expect(line.variantKey).toBe('non_ac');
  });
});

// ─── Offer preview includes add-on total (Fix 1) ──────────────────────────────

describe('Offer preview — scoped offer eligibility reflects add-on price', () => {
  beforeEach(() => axios.post.mockClear());

  // Chai (im1) base price = 30. Modifier "Extra Sugar" = +5 → effective unit = 35.
  // Scoped offer: itemIds: ['im1'], minOrderAmount: 33.
  // Without fix: applicableSubtotal = 30*1 = 30 → "Add ₹3 more".
  // With fix:    applicableSubtotal = 35*1 = 35 → eligible ("Saves ₹10").
  const SCOPED_OFFER = {
    _id: 'sc1',
    label: 'Chai Deal',
    code: 'CHAI10',
    type: 'fixed',
    value: 10,
    isActive: true,
    startAt: new Date('2020-01-01').getTime(),
    endAt: new Date('2030-01-01').getTime(),
    minOrderAmount: 33,
    maxUses: null,
    usageCount: 0,
    itemIds: ['im1'],
    comboItems: [],
    comboPrice: 0,
  };

  it('offer deal card shows "save ₹10" once add-on pushes scoped subtotal past minOrderAmount', async () => {
    renderOS({ target: TARGET_COUNTER, offers: [SCOPED_OFFER] });
    fireEvent.click(screen.getByTestId('chip-all'));
    // Open Chai picker
    fireEvent.click(screen.getByText('Chai'));
    const dialog = screen.getByRole('dialog', { name: /chai/i });
    // Select "Extra Sugar" (+5) — this makes per-unit = 35 > minOrderAmount 33
    fireEvent.click(within(dialog).getByText('Extra Sugar'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));

    // Navigate to the Offers view via the rail entry (Task 2 replaced the old pill row)
    const rail = document.querySelector('[data-testid="category-rail"]');
    const railEntry = rail.querySelector('[data-testid="offers-rail-entry"]');
    expect(railEntry).toBeTruthy();
    fireEvent.click(railEntry);

    // The deal card should now show "save ₹10" (eligible — add-on included in subtotal)
    const dealCards = document.querySelector('[data-testid="deal-cards"]');
    expect(dealCards).toBeTruthy();
    expect(dealCards.textContent).toMatch(/save\s*₹10/i);
  });

  it('PUNCH payload still sends bare variant price (not add-on inclusive)', async () => {
    const onPunched = vi.fn();
    renderOS({ target: TARGET_COUNTER, offers: [SCOPED_OFFER], onPunched });
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Chai'));
    const dialog = screen.getByRole('dialog', { name: /chai/i });
    fireEvent.click(within(dialog).getByText('Extra Sugar'));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    // Counter has two punch buttons; click "Punch (pay later)" — either fires axios
    fireEvent.click(screen.getByRole('button', { name: /punch \(pay later\)/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'im1');
    // price must be bare variant/base price (30), NOT 35
    expect(line.price).toBe(30);
  });
});

// ─── Existing zone pricing unaffected ─────────────────────────────────────────

describe('Zone pricing still works for plain zone items (no modifiers)', () => {
  beforeEach(() => axios.post.mockClear());

  const ZONE_SIMPLE = {
    _id: 'zs1',
    name: 'Latte',
    price: 100,
    category: 'Coffee',
    isVeg: true,
    variantType: 'zone',
    priceVariants: [
      { key: 'ac', label: 'AC', price: 130 },
      { key: 'non_ac', label: 'Non-AC', price: 100 },
    ],
  };

  it('zone item without modifiers auto-adds without picker (AC price)', async () => {
    const onPunched = vi.fn();
    render(
      <OrderScreen
        restaurantId={RID}
        menu={[ZONE_SIMPLE]}
        favorites={[]}
        categoryColors={{}}
        fastOrderMode="both"
        presetCharges={[]}
        offers={[]}
        target={{ tableId: 't1', label: 'Spot', isAc: true }}
        onPunched={onPunched}
        onBack={vi.fn()}
        onHold={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Latte'));
    // No picker (zone, no modifiers)
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    // Use last call since mock may have prior calls from other tests
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'zs1');
    expect(line.price).toBe(130); // AC price
    expect(line.variantKey).toBe('ac');
  });
});
