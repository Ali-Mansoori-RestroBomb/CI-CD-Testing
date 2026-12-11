import SegmentPage from '../../../components/site/SegmentPage';
import { SEGMENTS } from '../../../data/segments';
import { pageMetadata } from '../../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/for/cafes');

export default function Page() {
  return <SegmentPage data={SEGMENTS.cafes} />;
}
