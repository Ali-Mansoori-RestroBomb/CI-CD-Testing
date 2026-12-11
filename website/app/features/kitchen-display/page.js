import { PLATFORM } from '../../../data/platformPages';
import PlatformPage from '../../../components/site/PlatformPage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = PLATFORM['kitchen-display'];

export const generateMetadata = () => pageMetadata('/features/kitchen-display');

export default function KitchenDisplayPage() {
  return <PlatformPage page={page} />;
}
