import { useSearchParams } from 'react-router-dom';
import { MappingWizardBody } from '../ItemMappingWizard.jsx';

const VENDORS = ['swiggy', 'zomato'];

export default function MappingTab({ restaurantId }) {
  const [params, setParams] = useSearchParams();
  const vendor = VENDORS.includes(params.get('vendor')) ? params.get('vendor') : 'swiggy';

  const setVendor = (v) => {
    const next = new URLSearchParams(params);
    next.set('view', 'mapping');
    next.set('vendor', v);
    setParams(next);
  };

  return (
    <div className="rounded-lg border bg-white">
      <div className="p-4 border-b flex items-center gap-2">
        {VENDORS.map((v) => (
          <button
            key={v}
            onClick={() => setVendor(v)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium capitalize ${vendor === v ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          >
            {v}
          </button>
        ))}
      </div>
      <MappingWizardBody restaurantId={restaurantId} vendor={vendor} />
    </div>
  );
}
