import LegalPage from '../../components/site/LegalPage';
import { PRIVACY } from '../../data/legal';

export const metadata = {
  // No "| RestroBomb" — the root layout template appends it.
  title: 'Privacy — What We Collect, and Whose It Is',
  description:
    'What we collect about you, what we hold on behalf of your restaurant about its diners, who else sees it, how long it is kept, and how to get it back.',
  alternates: { canonical: 'https://restrobomb.com/privacy' },
  openGraph: {
    title: 'RestroBomb privacy policy',
    description: 'What we collect, whose data is whose under the DPDP Act, who else sees it, and how long it is kept.',
    url: 'https://restrobomb.com/privacy',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
};

export default function PrivacyPage() {
  return <LegalPage page={PRIVACY} />;
}
