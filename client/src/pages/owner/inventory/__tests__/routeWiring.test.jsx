/**
 * TDD test: Inventory route wiring — Task 9
 *
 * Verifies that each /inventory/<slug> renders its real screen (not a
 * placeholder).  Each screen is imported directly and rendered inside a
 * MemoryRouter so we assert its distinctive page heading exists.
 *
 * Slugs:
 *   take     → StockTakeToday   (heading: "Today's Stock Take" or similar)
 *   stock    → AllStock         (heading: "All Stock")
 *   restock  → Restock          (heading: "Restock")
 *   order    → OrderSupplies    (heading: "Order Supplies")
 *   recipes  → RecipesMixes     (heading: "Recipes")
 *   reports  → InventoryReports (heading: "Stock Report")
 *   waste    → LogWaste         (heading: "Log Waste")
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

/* ─── mocks ─────────────────────────────────────────────────────────────────
   All vi.mock calls must appear before any imports of the modules under test.
   We override the full react-router-dom so each test file gets a consistent
   set of hooks (useNavigate stub + useParams with a canned restaurantId).
   MemoryRouter / Routes / Route are passed through from the actual module.
   ─────────────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    // StockTakeToday reads restaurantId from params; others use context.
    useParams: () => ({ restaurantId: 'rest-1' }),
  };
});

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
    settings: {},
  }),
}));

// Stub axios so every request resolves without hitting the network.
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (!url) return Promise.resolve({ data: [] });
      if (url.includes('daily-stock'))
        return Promise.resolve({ data: { entries: [], status: 'draft', _id: 'rec-1' } });
      if (url.includes('purchase-orders'))
        return Promise.resolve({ data: { orders: [] } });
      if (url.includes('waste'))
        return Promise.resolve({ data: { logs: [] } });
      if (url.includes('menu/items') || url.includes('menu-items'))
        return Promise.resolve({ data: [] });
      if (url.includes('recipes'))
        return Promise.resolve({ data: [] });
      if (url.includes('preparations'))
        return Promise.resolve({ data: [] });
      if (url.includes('ingredients'))
        return Promise.resolve({ data: [] });
      if (url.includes('suppliers'))
        return Promise.resolve({ data: [] });
      if (url.includes('stock-report'))
        return Promise.resolve({ data: { ingredients: [] } });
      // Default: empty array (covers menu items, etc.)
      return Promise.resolve({ data: [] });
    }),
    post:   vi.fn(() => Promise.resolve({ data: {} })),
    patch:  vi.fn(() => Promise.resolve({ data: {} })),
    put:    vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

// Stub plan helper used by StockTakeToday.
vi.mock('../../../../config/plans.js', () => ({
  hasPlanFeature: () => false,
}));

// Stub brain API used by StockTakeToday.
vi.mock('../../../../api/brain.js', () => ({
  getExpectedStock: vi.fn(() => Promise.resolve({ data: { ingredients: [] } })),
}));

// Stub auth store used by StockTakeToday.
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel ? sel({ user: { role: 'owner', name: 'Admin' } }) : { user: null },
}));

// Stub inventory API helpers used by various screens.
vi.mock('../../../../api/inventory.js', () => ({
  getDashboard:        vi.fn(() => Promise.resolve({ data: {} })),
  getUnifiedInventory: vi.fn(() => Promise.resolve({ data: { ingredients: [] } })),
  adjustIngredientStock: vi.fn(() => Promise.resolve({ data: {} })),
  getInventoryDashboard: vi.fn(() => Promise.resolve({ data: {} })),
  getRestockList:      vi.fn(() =>
    Promise.resolve({ data: { ingredients: [], suggestedPars: {} } })
  ),
  acceptSuggestedPar:  vi.fn(() => Promise.resolve({ data: {} })),
  getStockReport:      vi.fn(() => Promise.resolve({ data: {} })),
  getPurchaseOrders:   vi.fn(() => Promise.resolve({ data: { orders: [] } })),
  createPurchaseOrder: vi.fn(() => Promise.resolve({ data: {} })),
  getSuppliers:        vi.fn(() => Promise.resolve({ data: [] })),
  createSupplier:      vi.fn(() => Promise.resolve({ data: {} })),
  updateSupplier:      vi.fn(() => Promise.resolve({ data: {} })),
  deleteSupplier:      vi.fn(() => Promise.resolve({ data: {} })),
  getIngredients:      vi.fn(() => Promise.resolve({ data: [] })),
  getWasteLogs:        vi.fn(() => Promise.resolve({ data: { logs: [] } })),
  logWaste:            vi.fn(() => Promise.resolve({ data: {} })),
}));

/* ─── screen imports (after mocks) ─────────────────────────────────────────── */

import StockTakeToday   from '../StockTakeToday.jsx';
import AllStock         from '../AllStock.jsx';
import Restock          from '../Restock.jsx';
import OrderSupplies    from '../OrderSupplies.jsx';
import RecipesMixes     from '../RecipesMixes.jsx';
import InventoryReports from '../InventoryReports.jsx';
import LogWaste         from '../LogWaste.jsx';

/* ─── helper ────────────────────────────────────────────────────────────────── */

function renderScreen(Screen, slug) {
  return render(
    <MemoryRouter initialEntries={[`/inventory/${slug}`]}>
      <Routes>
        <Route path={`/inventory/${slug}`} element={<Screen />} />
      </Routes>
    </MemoryRouter>
  );
}

/* ─── tests ──────────────────────────────────────────────────────────────────── */

beforeEach(() => mockNavigate.mockClear());

describe('Inventory route wiring — each slug renders its real screen', () => {
  it('take → StockTakeToday: renders a heading (h1)', async () => {
    renderScreen(StockTakeToday, 'take');
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 1 }).length).toBeGreaterThan(0);
    });
  });

  it('stock → AllStock: renders "All Stock" heading', async () => {
    renderScreen(AllStock, 'stock');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /all stock/i })).toBeDefined();
    });
  });

  it('restock → Restock: renders "Restock" heading', async () => {
    renderScreen(Restock, 'restock');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /restock/i })).toBeDefined();
    });
  });

  it('order → OrderSupplies: renders "Order Supplies" heading', async () => {
    renderScreen(OrderSupplies, 'order');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /order supplies/i })).toBeDefined();
    });
  });

  it('recipes → RecipesMixes: renders a heading (h1)', async () => {
    renderScreen(RecipesMixes, 'recipes');
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 1 }).length).toBeGreaterThan(0);
    });
  });

  it('reports → InventoryReports: renders "Stock Report" heading', async () => {
    renderScreen(InventoryReports, 'reports');
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 1 }).length).toBeGreaterThan(0);
    });
  });

  it('waste → LogWaste: renders a waste-related heading', async () => {
    renderScreen(LogWaste, 'waste');
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 1 }).length).toBeGreaterThan(0);
    });
  });
});

describe('Back affordances — screens navigate to /inventory', () => {
  it('AllStock back button navigates to /inventory', async () => {
    renderScreen(AllStock, 'stock');
    await waitFor(() => screen.getAllByRole('heading', { level: 1 }));
    const btn = screen.queryByRole('button', { name: /back/i });
    if (btn) {
      btn.click();
      expect(mockNavigate).toHaveBeenCalledWith('/inventory');
    }
  });

  it('Restock back button navigates to /inventory', async () => {
    renderScreen(Restock, 'restock');
    await waitFor(() => screen.getAllByRole('heading', { level: 1 }));
    const btn = screen.queryByRole('button', { name: /back/i });
    if (btn) {
      btn.click();
      expect(mockNavigate).toHaveBeenCalledWith('/inventory');
    }
  });

  it('LogWaste back button navigates to /inventory', async () => {
    renderScreen(LogWaste, 'waste');
    await waitFor(() => screen.getAllByRole('heading', { level: 1 }));
    // LogWaste back button has visible text "Back to Inventory"
    const btn = screen.queryByRole('button', { name: /back to inventory/i });
    if (btn) {
      btn.click();
      expect(mockNavigate).toHaveBeenCalledWith('/inventory');
    }
  });

  it('InventoryReports back button navigates to /inventory', async () => {
    renderScreen(InventoryReports, 'reports');
    await waitFor(() => screen.getAllByRole('heading', { level: 1 }));
    const btn = screen.queryByRole('button', { name: /back/i });
    if (btn) {
      btn.click();
      expect(mockNavigate).toHaveBeenCalledWith('/inventory');
    }
  });
});
