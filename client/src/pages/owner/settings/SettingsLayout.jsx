import { useParams, Navigate } from 'react-router-dom';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import {
  useRestaurant,
  useRefetchRestaurant,
} from '../../../context/RestaurantContext.jsx';
import { getVisibleCategories } from './settingsCategories.jsx';
import SettingsRail from './SettingsRail.jsx';
import SettingsContent from './SettingsContent.jsx';

/**
 * Two-pane settings shell rendered at /settings and /settings/:category.
 *
 * Layout (ui-ux-pro-max guidance):
 *   - PageHeader with "Settings" title (consistent heading-hierarchy, Priority 6)
 *   - flex row: fixed-width rail (w-56) + fluid content pane (flex-1)
 *   - gap-8 between panes (8dp spacing rhythm, Priority 5)
 *   - max-w-5xl centres the layout on wide screens (container-width, Priority 5)
 *
 * Routing:
 *   - No :category param → default to cats[0].id (no redirect needed, avoids
 *     extra history entry for /settings base route)
 *   - Unknown :category → Navigate replace to /settings/cats[0].id
 *
 * Guards:
 *   - restaurant not yet loaded → spinner text
 *   - no visible categories → empty message (edge case)
 */
export default function SettingsLayout() {
  const restaurant = useRestaurant();
  const refetchRestaurant = useRefetchRestaurant();
  const { category: categoryParam } = useParams();

  // Loading guard
  if (!restaurant) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-slate-400">
        Loading settings…
      </div>
    );
  }

  const cats = getVisibleCategories(restaurant);

  // Empty guard (should never happen in practice)
  if (cats.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-slate-400">
        No settings available.
      </div>
    );
  }

  // Default active id: param or first category
  const activeId = categoryParam || cats[0].id;
  const active = cats.find((c) => c.id === activeId);

  // Unknown category → redirect to first
  if (!active) {
    return <Navigate to={`/settings/${cats[0].id}`} replace />;
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Settings" />

      <div className="flex gap-8">
        <SettingsRail categories={cats} activeId={activeId} />
        <SettingsContent
          category={active}
          restaurant={restaurant}
          refetch={refetchRestaurant}
        />
      </div>
    </div>
  );
}
