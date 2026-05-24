import { COMPETITORS } from '@/data/competitors';
import ComparisonDeepDive from '@/components/ComparisonDeepDive';

const competitor = COMPETITORS.petpooja;
const url = 'https://restrobomb.com/vs/petpooja';

export const metadata = {
  title: competitor.metaTitle,
  description: competitor.metaDescription,
  alternates: { canonical: url },
  openGraph: {
    title: competitor.metaTitle,
    description: competitor.metaDescription,
    url,
    type: 'article',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: competitor.metaTitle,
    description: competitor.metaDescription,
  },
};

export default function PetpoojaPage() {
  return <ComparisonDeepDive competitor={competitor} slug="petpooja" />;
}
