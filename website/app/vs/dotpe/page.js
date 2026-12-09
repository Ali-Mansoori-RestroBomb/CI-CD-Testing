import { COMPETITORS } from '../../../data/competitors';
import ComparePage from '../../../components/site/ComparePage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = COMPETITORS['dotpe'];

export const generateMetadata = () => pageMetadata('/vs/dotpe');

export default function DotpePage() {
  return <ComparePage page={page} />;
}
