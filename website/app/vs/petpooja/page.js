import { COMPETITORS } from '../../../data/competitors';
import ComparePage from '../../../components/site/ComparePage';
import { pageMetadata } from '../../../lib/seo/meta.js';

const page = COMPETITORS['petpooja'];

export const generateMetadata = () => pageMetadata('/vs/petpooja');

export default function PetpoojaPage() {
  return <ComparePage page={page} />;
}
