import { PLATFORM } from '../../../data/platformPages';
import PlatformPage from '../../../components/site/PlatformPage';

const page = PLATFORM['analytics'];
const url = 'https://restrobomb.com/features/analytics';

export const metadata = {
  title: page.metaTitle,
  description: page.metaDescription,
  alternates: { canonical: url },
  openGraph: {
    title: page.metaTitle,
    description: page.metaDescription,
    url,
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: { card: 'summary_large_image', title: page.metaTitle, description: page.metaDescription },
};

export default function AnalyticsPage() {
  return <PlatformPage page={page} />;
}
