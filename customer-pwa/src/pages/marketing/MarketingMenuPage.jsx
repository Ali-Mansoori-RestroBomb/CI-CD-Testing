import { useParams, useSearchParams } from 'react-router-dom';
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
  return <Theme restaurantId={restaurantId} data={{ ...data, config }} />;
}
