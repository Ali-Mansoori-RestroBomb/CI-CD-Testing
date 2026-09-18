import { PLATFORM } from '../../../data/platformPages';
import PlatformPage from '../../../components/site/PlatformPage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = PLATFORM['inventory'];

export const generateMetadata = () => pageMetadata('/features/inventory');

export default function InventoryPage() {
  return <PlatformPage page={page} />;
}
