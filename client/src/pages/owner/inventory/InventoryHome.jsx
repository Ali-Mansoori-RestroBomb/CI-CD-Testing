/**
 * InventoryHome — Direction D task-tile hub.
 *
 * Renders the Inventory landing page as a 2-column responsive tile grid in
 * two groups:
 *   Every day: Take today's stock (hero) · Restock · Log waste
 *   Manage:    All stock · Order supplies · Recipes & mixes · Reports
 *
 * Fetches getDashboard for live counts (lowStockCount, totalIngredients,
 * totalStockValue).  Each tile navigates to /inventory/<slug>.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import InventoryTile from './InventoryTile.jsx';
import { getDashboard } from '../../../api/inventory.js';
import InventoryAlertBanner from '../../../components/owner/InventoryAlertBanner.jsx';
import { InventoryOfferSuggestions } from '../InventoryPage.jsx';

// ---------------------------------------------------------------------------
// Inline SVG icons (no emoji, no external icon lib)
// ---------------------------------------------------------------------------

function IconClipboard() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12h6M9 16h4" />
    </svg>
  );
}

function IconTruck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <rect x="1" y="3" width="15" height="13" rx="1" />
      <path d="M16 8h4l3 3v5h-7V8z" />
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function IconBox() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

function IconShoppingCart() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </svg>
  );
}

function IconBeaker() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <path d="M9 3h6v8l3.87 6.46A2 2 0 0 1 17.14 21H6.86a2 2 0 0 1-1.73-2.54L9 11V3z" />
      <line x1="6" y1="9" x2="18" y2="9" />
    </svg>
  );
}

function IconChart() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
      <line x1="2" y1="20" x2="22" y2="20" />
    </svg>
  );
}

function IconPackage() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-6 w-6">
      <path d="M16.5 9.4l-9-5.19M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatCurrency(v) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(v);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function InventoryHome() {
  const restaurant = useRestaurant();
  const navigate = useNavigate();
  const restaurantId = restaurant?._id;

  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurant?._id) return;
    setLoading(true);
    getDashboard(restaurant._id)
      .then((res) => setDashboard(res.data))
      .catch(() => setDashboard(null))
      .finally(() => setLoading(false));
  }, [restaurant?._id]);

  const lowCount = dashboard?.lowStockCount ?? 0;
  const totalIngredients = dashboard?.totalIngredients ?? null;
  const totalValue = dashboard?.totalStockValue ?? null;

  // Status description line
  const statusParts = [];
  if (totalIngredients !== null) statusParts.push(`${totalIngredients} ingredients`);
  if (totalValue !== null) statusParts.push(`${formatCurrency(totalValue)} stock value`);
  const statusLine = loading
    ? 'Loading stock summary...'
    : statusParts.length
    ? statusParts.join(' · ')
    : 'Stock overview';

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader
        title="Inventory"
        description={statusLine}
      />

      <InventoryAlertBanner restaurantId={restaurantId} />
      <InventoryOfferSuggestions restaurantId={restaurantId} />

      {/* Group 1: Every day */}
      <section aria-labelledby="group-everyday">
        <h2
          id="group-everyday"
          className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-400"
        >
          Every day
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
          {/* Hero tile — full width on small, half on wide */}
          <InventoryTile
            hero
            title="Take today's stock"
            subtitle="Enter opening counts for today"
            icon={<IconClipboard />}
            onClick={() => navigate('/inventory/take')}
          />
          {/* Restock — alert when low items */}
          <InventoryTile
            title="Restock"
            subtitle={lowCount > 0 ? `${lowCount} item${lowCount === 1 ? '' : 's'} running low` : 'All stock OK'}
            icon={<IconTruck />}
            badge={lowCount > 0 ? lowCount : undefined}
            alert={lowCount > 0}
            onClick={() => navigate('/inventory/restock')}
          />
          {/* Log waste */}
          <InventoryTile
            title="Log waste"
            subtitle="Record spoilage or spillage"
            icon={<IconTrash />}
            onClick={() => navigate('/inventory/waste')}
          />
        </div>
      </section>

      {/* Group 2: Manage */}
      <section aria-labelledby="group-manage">
        <h2
          id="group-manage"
          className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-400"
        >
          Manage
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <InventoryTile
            title="All stock"
            subtitle="View & adjust every ingredient"
            icon={<IconBox />}
            onClick={() => navigate('/inventory/stock')}
          />
          <InventoryTile
            title="Order supplies"
            subtitle="Raise purchase orders"
            icon={<IconShoppingCart />}
            onClick={() => navigate('/inventory/order')}
          />
          <InventoryTile
            title="Recipes & mixes"
            subtitle="Bills of materials"
            icon={<IconBeaker />}
            onClick={() => navigate('/inventory/recipes')}
          />
          <InventoryTile
            title="Link to stock"
            subtitle="Beverages & add-ons → ingredient"
            icon={(
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            )}
            onClick={() => navigate('/inventory/stock-links')}
          />
          <InventoryTile
            title="Reports"
            subtitle="Usage, variance & stock reports"
            icon={<IconChart />}
            onClick={() => navigate('/inventory/reports')}
          />
          <InventoryTile
            title="Packaging"
            subtitle="Packaging material rules per order"
            icon={<IconPackage />}
            onClick={() => navigate('/inventory/packaging')}
          />
        </div>
      </section>
    </div>
  );
}
