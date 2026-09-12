import LegalPage from '../../components/site/LegalPage';
import { getPage } from '../../lib/content.js';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/privacy');

export default function PrivacyPage() {
  return <LegalPage page={getPage('/privacy')} />;
}
