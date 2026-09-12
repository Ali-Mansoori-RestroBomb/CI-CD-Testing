import LegalPage from '../../components/site/LegalPage';
import { getPage } from '../../lib/content.js';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/terms');

export default function TermsPage() {
  return <LegalPage page={getPage('/terms')} />;
}
