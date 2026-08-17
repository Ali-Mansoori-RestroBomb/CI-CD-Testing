import { useLocation } from 'react-router-dom';
import BrandLogo from '../ui/BrandLogo.jsx';

/** Longest-prefix match of the current path against sidebar links → page title. */
function deriveTitle(pathname, sidebarGroups) {
  let best = null;
  for (const g of sidebarGroups || []) {
    for (const l of g.links || []) {
      if (pathname === l.to || pathname.startsWith(l.to + '/')) {
        if (!best || l.to.length > best.to.length) best = l;
      }
    }
  }
  return best?.label || null;
}

/**
 * Mobile top app bar (md:hidden), sticky. Brand mark + derived page title +
 * an actions slot (notification bell / Ask entry). Navigation itself lives in
 * the bottom bar + More sheet — this bar has no menu trigger.
 */
export default function MobileAppBar({ brandName, sidebarGroups, actions }) {
  const { pathname } = useLocation();
  const title = deriveTitle(pathname, sidebarGroups);
  return (
    <div className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 border-b border-gray-200 bg-white px-4 md:hidden">
      <BrandLogo size={24} className="shrink-0" />
      <span className="flex-1 truncate text-base font-semibold text-gray-900">{title || brandName}</span>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}
