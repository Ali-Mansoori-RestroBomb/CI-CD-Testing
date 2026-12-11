import { useParams } from 'react-router-dom';
import MenuImportTab from './menuExtraction/MenuImportTab.jsx';
import ResetOwnerPasswordButton from './quickCreate/ResetOwnerPasswordButton.jsx';

export default function QuickMenuPage() {
  const { id } = useParams();
  return (
    <div className="mx-auto max-w-3xl p-4">
      <h1 className="mb-4 text-xl font-semibold text-gray-900">Add menu from photos</h1>
      <MenuImportTab restaurantId={id} />
      <div className="mt-8 border-t border-gray-100 pt-4">
        <ResetOwnerPasswordButton restaurantId={id} />
      </div>
    </div>
  );
}
