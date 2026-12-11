import { PLATFORM } from '../../../data/platformPages';
import PlatformPage from '../../../components/site/PlatformPage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = PLATFORM['analytics'];

export const generateMetadata = () => pageMetadata('/features/analytics');

export default function AnalyticsPage() {
  return <PlatformPage page={page} />;
}
