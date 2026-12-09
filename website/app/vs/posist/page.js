import { COMPETITORS } from '../../../data/competitors';
import ComparePage from '../../../components/site/ComparePage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = COMPETITORS['posist'];

export const generateMetadata = () => pageMetadata('/vs/posist');

export default function PosistPage() {
  return <ComparePage page={page} />;
}
