import LegalPage from '../../components/site/LegalPage';
import { TERMS } from '../../data/legal';

export const metadata = {
  // No "| RestroBomb" — the root layout template appends it.
  title: 'Terms — What We Provide, and What Happens If You Leave',
  description:
    'The agreement between your restaurant and RestroBomb: what we provide, how billing works, what your data is and how to take it with you, and the limits of what we promise.',
  alternates: { canonical: 'https://restrobomb.com/terms' },
  openGraph: {
    title: 'RestroBomb terms of service',
    description: 'What we provide, how billing works, what your data is, and the limits of what we promise.',
    url: 'https://restrobomb.com/terms',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
};

export default function TermsPage() {
  return <LegalPage page={TERMS} />;
}
