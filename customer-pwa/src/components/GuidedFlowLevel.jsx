import GuidedProductCard from './GuidedProductCard.jsx';

const GRADIENTS = [
  'from-orange-400 to-amber-300',
  'from-rose-400 to-pink-300',
  'from-violet-400 to-purple-300',
  'from-sky-400 to-cyan-300',
  'from-emerald-400 to-green-300',
  'from-fuchsia-400 to-pink-300',
  'from-amber-400 to-yellow-300',
  'from-teal-400 to-cyan-300',
];

const EMOJIS = ['🍦', '🧋', '🍔', '🍟', '🍕', '🌮', '🥗', '🍰', '☕', '🍗', '🌯', '🥙', '🍜', '🍩'];

export default function GuidedFlowLevel({ node, nodes, onNavigate, onAddToCart, onDetailOpen }) {
  // Leaf — product cards
  if (node && node.items) {
    if (node.items.length === 0) {
      return (
        <div className="flex min-h-[40vh] flex-col items-center justify-center px-4 text-center">
          <span className="text-5xl mb-3">😕</span>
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

  // Branch — navigation cards
  const childIds = node ? node.children : [];
  const nodeMap = new Map((nodes || []).map((n) => [n.id, n]));
  const childNodes = childIds.map((id) => nodeMap.get(id)).filter(Boolean);

  if (childNodes.length === 0) return null;

  // Single item: full-width card. 2+: grid
  const isSingle = childNodes.length === 1;

  return (
    <div className={isSingle ? 'flex flex-col gap-4 px-4 py-2' : 'grid grid-cols-2 gap-3 px-4 py-2'}>
      {childNodes.map((child, i) => {
        const gradient = GRADIENTS[i % GRADIENTS.length];
        const emoji = EMOJIS[i % EMOJIS.length];

        return (
          <button
            key={child.id}
            type="button"
            onClick={() => onNavigate(child.id)}
            className={`group relative overflow-hidden rounded-2xl shadow-md transition-all active:scale-[0.96] hover:shadow-lg ${
              isSingle ? 'min-h-[180px]' : 'min-h-[140px]'
            }`}
          >
            {child.imageUrl ? (
              <>
                <img
                  src={child.imageUrl}
                  alt={child.label}
                  className="absolute inset-0 h-full w-full object-cover"
                  loading="lazy"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
              </>
            ) : (
              <div className={`absolute inset-0 bg-gradient-to-br ${gradient}`} />
            )}
            <div className="relative flex h-full flex-col items-center justify-center p-4">
              {!child.imageUrl && (
                <span className={`${isSingle ? 'text-6xl' : 'text-5xl'} mb-2 drop-shadow-sm`}>
                  {emoji}
                </span>
              )}
              <p className={`${isSingle ? 'text-2xl' : 'text-lg'} font-extrabold ${
                child.imageUrl ? 'text-white drop-shadow-md' : 'text-white drop-shadow-sm'
              }`}>
                {child.label}
              </p>
              {!child.imageUrl && (
                <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white/25 px-3 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                  Explore →
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
