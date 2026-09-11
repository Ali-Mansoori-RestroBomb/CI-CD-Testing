import LegalPage from '../../components/site/LegalPage';
import { PRIVACY } from '../../data/legal';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/privacy');

export default function PrivacyPage() {
  return <LegalPage page={PRIVACY} />;
}
