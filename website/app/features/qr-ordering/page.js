import { PLATFORM } from '../../../data/platformPages';
import PlatformPage from '../../../components/site/PlatformPage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = PLATFORM['qr-ordering'];

export const generateMetadata = () => pageMetadata('/features/qr-ordering');

export default function QrOrderingPage() {
  return <PlatformPage page={page} />;
}
