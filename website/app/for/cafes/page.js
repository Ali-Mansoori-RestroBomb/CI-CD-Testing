import SegmentPage from '../../../components/site/SegmentPage';
import { SEGMENTS } from '../../../data/segments';

export const metadata = {
  title: SEGMENTS.cafes.meta.title,
  description: SEGMENTS.cafes.meta.description,
  alternates: { canonical: '/for/cafes' },
};

export default function Page() {
  return <SegmentPage data={SEGMENTS.cafes} />;
}
