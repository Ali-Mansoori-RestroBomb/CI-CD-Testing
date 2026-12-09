import { useParams, Navigate, Link } from 'react-router-dom';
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

  // True only when the URL has an explicit :category segment.
  // Used to drive the mobile list→detail split:
  //   mobile + no param  → show rail only (list view)
  //   mobile + param     → show content only (detail view) + Back link
  //   desktop (md+)      → always show both panes
  const hasCategoryParam = Boolean(categoryParam);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Settings" />

      <div className="flex gap-8">
        {/* Rail wrapper
            • no category param (mobile list):  show full-width, flex
            • category param active (mobile):   hidden md:flex (hidden on mobile, visible desktop)
        */}
        <div
          data-testid="settings-rail-wrapper"
          className={`${hasCategoryParam ? 'hidden md:flex' : 'flex'} md:sticky md:top-4 md:self-start md:max-h-[calc(100vh-5rem)] md:overflow-y-auto`}
        >
          <SettingsRail categories={cats} activeId={activeId} />
        </div>

        {/* Content wrapper
            • no category param (mobile list):  hidden md:block md:min-w-0 md:flex-1
            • category param active:            min-w-0 flex-1
        */}
        <div
          data-testid="settings-content-wrapper"
          className={
            hasCategoryParam
              ? 'min-w-0 flex-1'
              : 'hidden md:block md:min-w-0 md:flex-1'
          }
        >
          {/* Mobile-only back-to-list control (desktop shows both panes) */}
          {hasCategoryParam && (
            <Link
              to="/settings"
              className="md:hidden mb-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 rounded-lg"
              aria-label="Back to all settings"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5" />
                <path d="M12 19l-7-7 7-7" />
              </svg>
              Back
            </Link>
          )}
          <SettingsContent
            category={active}
            restaurant={restaurant}
            refetch={refetchRestaurant}
          />
        </div>
      </div>
    </div>
  );
}
