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
 * `?theme=lively|royal|fresh` overrides for previews/sales demos without saving.
 */
export default function MarketingMenuPage() {
  const { restaurantId } = useParams();
  const [searchParams] = useSearchParams();
  const data = useMenuData(restaurantId);
  const preview = searchParams.get('theme');
  const Theme = THEMES[preview] || THEMES[data.config?.menuTheme] || LivelyMenu;
  return <Theme restaurantId={restaurantId} data={data} />;
}
