import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import CateringSheet from './menuThemes/CateringSheet.jsx';
import { useMenuData } from './menuThemes/useMenuData.js';
import LivelyMenu from './menuThemes/LivelyMenu.jsx';
import RoyalMenu from './menuThemes/RoyalMenu.jsx';
import FreshMenu from './menuThemes/FreshMenu.jsx';

const THEMES = {
  lively: LivelyMenu,
  royal: RoyalMenu,
  fresh: FreshMenu,
};

/**
 * QR menu — theme picked by the restaurant (settings.marketing.menuTheme).
 * Preview overrides without saving: `?theme=lively|royal|fresh` and
 * `?accent=E23744` (hex, # optional).
 */
export default function MarketingMenuPage() {
  const { restaurantId } = useParams();
  const [searchParams] = useSearchParams();
  const data = useMenuData(restaurantId);
  const preview = searchParams.get('theme');
  const rawAccent = (searchParams.get('accent') || '').replace(/^#/, '');
  const accentPreview = /^[0-9a-f]{6}$/i.test(rawAccent) ? `#${rawAccent}` : null;
  const config = data.config && accentPreview ? { ...data.config, menuAccent: accentPreview } : data.config;
  const Theme = THEMES[preview] || THEMES[config?.menuTheme] || LivelyMenu;
  const [cateringOpen, setCateringOpen] = useState(false);
  return (
    <>
      <Theme restaurantId={restaurantId} data={{ ...data, config }} />
      {config ? (
        <button
          onClick={() => setCateringOpen(true)}
          className="fixed right-4 z-20 rounded-full border-2 border-stone-900 bg-white px-4 py-2 text-xs font-extrabold text-stone-900 shadow-[3px_3px_0_rgba(28,25,23,0.9)] transition active:scale-95"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px)' }}
        >
          Party / bulk order?
        </button>
      ) : null}
      <CateringSheet restaurantId={restaurantId} open={cateringOpen} onClose={() => setCateringOpen(false)} />
    </>
  );
}
