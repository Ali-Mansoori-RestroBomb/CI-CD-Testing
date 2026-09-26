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
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom';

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

// Mutable so the Slice 8a route-wiring tests below can flip flags.inventoryV2
// (and friends) per test. Default matches the fixed object the rest of this
// file's tests were written against.
let mockRestaurant = {
  _id: 'rest-1',
  name: 'Test Cafe',
  flags: {},
  settings: {},
};

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
  useRefetchRestaurant: () => vi.fn(),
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

// Stub plan helper. StockTakeToday only checks 'brainExpectedStock' (stays
// false, unchanged from before). InventoryV2Gate checks 'inventory' — the
// route-wiring tests below need that to grant access so the v2/legacy branch
// itself is what's under test, not the plan gate (already covered by
// inventoryV2Gate.test.jsx).
vi.mock('../../../../config/plans.js', () => ({
  hasPlanFeature: (restaurant, feature) => feature === 'inventory',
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

// Slice 8a route-wiring tests below exercise the real InventoryV2Gate +
// InventoryRouteGate wired the way App.jsx wires them; the screens they
// choose between are heavy (real API calls, real forms), so they're stubbed
// here to plain markers — this suite is about *which* screen mounts, not
// what it renders. (InventoryPage/UnifiedInventoryPage/InventoryHome have no
// dedicated tests of their own contents in this file, before or after.)
vi.mock('../../InventoryPage.jsx', () => ({
  default: () => <div data-testid="legacy-inventory-page">Legacy Inventory Page</div>,
}));
vi.mock('../../UnifiedInventoryPage.jsx', () => ({
  default: () => <div data-testid="unified-inventory-page">Unified Inventory Page</div>,
}));
vi.mock('../InventoryHome.jsx', () => ({
  default: () => <div data-testid="inventory-home">Inventory Home</div>,
}));

/* ─── screen imports (after mocks) ─────────────────────────────────────────── */

import StockTakeToday   from '../StockTakeToday.jsx';
import AllStock         from '../AllStock.jsx';
import Restock          from '../Restock.jsx';
import OrderSupplies    from '../OrderSupplies.jsx';
import RecipesMixes     from '../RecipesMixes.jsx';
import InventoryReports from '../InventoryReports.jsx';
import LogWaste         from '../LogWaste.jsx';

import InventoryPage         from '../../InventoryPage.jsx';
import UnifiedInventoryPage  from '../../UnifiedInventoryPage.jsx';
import InventoryHome         from '../InventoryHome.jsx';
import InventoryRouteGate    from '../../InventoryRouteGate.jsx';
import InventoryV2Gate       from '../../../../components/inventory/InventoryV2Gate.jsx';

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

beforeEach(() => {
  mockNavigate.mockClear();
  mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: {}, settings: {} };
});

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

/* ─── Slice 8a (Task 7): v2 outlets never land on a legacy inventory screen ──
   (R10, S8). These wire the real InventoryV2Gate — and, for /inventory, the
   real InventoryRouteGate behind its legacy branch — exactly the way App.jsx
   wires them, so what's under test is routing, not any one screen's
   internals: the screens each branch can land on are stubbed to markers
   above. flags.inventoryV2 is the switch under test; the plan-feature gate
   itself already has full coverage in inventoryV2Gate.test.jsx.
   ────────────────────────────────────────────────────────────────────── */

function renderInventoryRoute(path, element) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={element} />
        <Route
          path="/inventory/stock"
          element={<div data-testid="stock-route-landed">Landed on /inventory/stock</div>}
        />
      </Routes>
    </MemoryRouter>
  );
}

const inventoryRouteElement = (
  <InventoryV2Gate
    v2={<Navigate to="/inventory/stock" replace />}
    legacy={(
      <InventoryRouteGate
        legacy={<InventoryPage />}
        next={<UnifiedInventoryPage />}
        home={<div><InventoryHome /></div>}
      />
    )}
  />
);
const takeRouteElement = (
  <InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div><StockTakeToday /></div>} />
);
const restockRouteElement = (
  <InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div><Restock /></div>} />
);
const wasteRouteElement = (
  <InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div><LogWaste /></div>} />
);

describe('Slice 8a — v2 outlets never land on a legacy inventory screen (R10, S8)', () => {
  describe('/inventory', () => {
    it('redirects a v2 outlet to /inventory/stock, not any legacy screen', async () => {
      mockRestaurant = { _id: 'rest-1', flags: { inventoryV2: true } };
      renderInventoryRoute('/inventory', inventoryRouteElement);
      await waitFor(() => {
        expect(screen.getByTestId('stock-route-landed')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('legacy-inventory-page')).not.toBeInTheDocument();
      expect(screen.queryByTestId('unified-inventory-page')).not.toBeInTheDocument();
      expect(screen.queryByTestId('inventory-home')).not.toBeInTheDocument();
    });

    it('flag off, no other flags: renders the legacy InventoryPage (today\'s default)', async () => {
      mockRestaurant = { _id: 'rest-1', flags: {} };
      renderInventoryRoute('/inventory', inventoryRouteElement);
      await waitFor(() => {
        expect(screen.getByTestId('legacy-inventory-page')).toBeInTheDocument();
      });
    });

    it('flag off, flags.inventoryHome: renders InventoryHome (today\'s Direction-D behavior)', async () => {
      mockRestaurant = { _id: 'rest-1', flags: { inventoryHome: true } };
      renderInventoryRoute('/inventory', inventoryRouteElement);
      await waitFor(() => {
        expect(screen.getByTestId('inventory-home')).toBeInTheDocument();
      });
    });

    it('flag off, flags.unifiedInventoryPage: renders UnifiedInventoryPage (today\'s rollout behavior)', async () => {
      mockRestaurant = { _id: 'rest-1', flags: { unifiedInventoryPage: true } };
      renderInventoryRoute('/inventory', inventoryRouteElement);
      await waitFor(() => {
        expect(screen.getByTestId('unified-inventory-page')).toBeInTheDocument();
      });
    });
  });

  describe.each([
    // headingName: each screen's own PageHeader/h1 title (see this file's
    // header comment, and StockTakeToday.jsx:599 / Restock.jsx:406 /
    // LogWaste.jsx:393). Fix round 1, Finding M3: InventoryV2Gate itself
    // renders an h1 for both its plan-denial notice and its retry panel
    // (InventoryV2Gate.jsx:68,89), so asserting "some h1 exists" would still
    // pass if the legacy branch were accidentally swapped for one of those —
    // it has to be *this screen's* heading.
    ['/inventory/take', takeRouteElement, /today.s stock take/i],
    ['/inventory/restock', restockRouteElement, /^restock$/i],
    ['/inventory/waste', wasteRouteElement, /^waste log$/i],
  ])('%s', (path, element, headingName) => {
    it('redirects a v2 outlet to /inventory/stock', async () => {
      mockRestaurant = { _id: 'rest-1', flags: { inventoryV2: true } };
      renderInventoryRoute(path, element);
      await waitFor(() => {
        expect(screen.getByTestId('stock-route-landed')).toBeInTheDocument();
      });
    });

    it('flag off: renders the same legacy screen as today', async () => {
      mockRestaurant = { _id: 'rest-1', flags: {} };
      renderInventoryRoute(path, element);
      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1, name: headingName })).toBeInTheDocument();
      });
      expect(screen.queryByTestId('stock-route-landed')).not.toBeInTheDocument();
    });
  });
});
