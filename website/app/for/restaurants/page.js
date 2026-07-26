import SegmentPage from '../../../components/site/SegmentPage';
import { SEGMENTS } from '../../../data/segments';

export const metadata = {
  title: SEGMENTS.restaurants.meta.title,
  description: SEGMENTS.restaurants.meta.description,
  alternates: { canonical: '/for/restaurants' },
};

export default function Page() {
  return <SegmentPage data={SEGMENTS.restaurants} />;
}
