import LegalPage from '../../components/site/LegalPage';
import { TERMS } from '../../data/legal';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/terms');

export default function TermsPage() {
  return <LegalPage page={TERMS} />;
}
