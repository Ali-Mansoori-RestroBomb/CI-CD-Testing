import { useLocation } from 'react-router-dom';
import BrandLogo from '../ui/BrandLogo.jsx';

/** Longest-prefix match of the current path against nav links → page title. */
function deriveTitle(pathname, sidebarGroups, sidebarLinks) {
  const all = [
    ...(sidebarGroups || []).flatMap((g) => g.links || []),
    ...(sidebarLinks || []),
  ];
  let best = null;
  for (const l of all) {
    if (pathname === l.to || pathname.startsWith(l.to + '/')) {
      if (!best || l.to.length > best.to.length) best = l;
    }
  }
  return best?.label || null;
}

function IconDots() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

/**
 * Mobile top app bar (md:hidden), sticky. Brand mark + derived page title +
 * an actions slot (notification bell / Ask entry).
 *
 * Navigation normally lives in the bottom bar + More sheet, so this bar carries
 * no menu trigger. It grows one only when `onMenu` is passed, which AppLayout
 * does for the roles that get no bottom bar at all — a captain or a kitchen
 * screen. Those roles had no route to the More sheet, and Log out lives inside
 * it, so a captain on a tablet could not sign out at all (reported live at
 * Jalaram). One button, and only where it is the sole way in.
 */
export default function MobileAppBar({ brandName, sidebarGroups, sidebarLinks, actions, onMenu }) {
  const { pathname } = useLocation();
  const title = deriveTitle(pathname, sidebarGroups, sidebarLinks);
  return (
    <div className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 border-b border-gray-200 bg-white px-4 md:hidden">
      <BrandLogo size={24} className="shrink-0" />
      <span className="flex-1 truncate text-base font-semibold text-gray-900">{title || brandName}</span>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      {onMenu && (
        <button
          type="button"
          onClick={onMenu}
          aria-label="Menu"
          className="flex shrink-0 items-center justify-center min-h-[44px] min-w-[44px] -mr-2 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700"
        >
          <IconDots />
        </button>
      )}
    </div>
  );
}
