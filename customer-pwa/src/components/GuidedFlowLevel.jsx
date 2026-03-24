import GuidedProductCard from './GuidedProductCard.jsx';

export default function GuidedFlowLevel({ node, nodes, onNavigate, onAddToCart, onDetailOpen }) {
  if (node && node.items) {
    if (node.items.length === 0) {
      return (
        <div className="flex min-h-[40vh] flex-col items-center justify-center px-4 text-center">
          <p className="text-lg font-semibold text-gray-500">Items currently unavailable</p>
          <p className="mt-1 text-sm text-gray-400">Please go back and try another option</p>
        </div>
      );
    }
    return (
      <div className="grid grid-cols-2 gap-3 px-4 py-4">
        {node.items.map((item) => (
          <GuidedProductCard
            key={item._id}
            item={item}
            onAdd={onAddToCart}
            onDetailOpen={onDetailOpen}
          />
        ))}
      </div>
    );
  }

  const childIds = node ? node.children : [];
  const nodeMap = new Map((nodes || []).map((n) => [n.id, n]));
  const childNodes = childIds.map((id) => nodeMap.get(id)).filter(Boolean);

  if (childNodes.length === 0) return null;

  const useGrid = childNodes.length > 2;

  return (
    <div className={useGrid ? 'grid grid-cols-2 gap-3 px-4 py-4' : 'flex flex-col gap-3 px-4 py-4'}>
      {childNodes.map((child) => (
        <button
          key={child.id}
          type="button"
          onClick={() => onNavigate(child.id)}
          className="group flex flex-col items-center overflow-hidden rounded-2xl border-2 border-gray-200 bg-white shadow-sm transition hover:border-primary-400 hover:shadow-md active:scale-[0.97]"
        >
          {child.imageUrl ? (
            <img
              src={child.imageUrl}
              alt={child.label}
              className="h-32 w-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="flex h-32 w-full items-center justify-center bg-gradient-to-br from-primary-50 to-orange-50 text-4xl">
              🍽️
            </div>
          )}
          <div className="w-full px-4 py-3">
            <p className="text-base font-bold text-gray-800 group-hover:text-primary-700">
              {child.label}
            </p>
          </div>
        </button>
      ))}
    </div>
  );
}
