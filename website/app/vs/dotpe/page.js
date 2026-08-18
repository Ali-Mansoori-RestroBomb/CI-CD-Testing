import { COMPETITORS } from '../../../data/competitors';
import ComparePage from '../../../components/site/ComparePage';

const page = COMPETITORS['dotpe'];
const url = 'https://restrobomb.com/vs/dotpe';

export const metadata = {
  title: page.metaTitle,
  description: page.metaDescription,
  alternates: { canonical: url },
  openGraph: {
    title: page.metaTitle,
    description: page.metaDescription,
    url,
    type: 'article',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: { card: 'summary_large_image', title: page.metaTitle, description: page.metaDescription },
};

export default function DotpePage() {
  return <ComparePage page={page} />;
}
