// client/src/pages/owner/spotmap/ItemGridCart.jsx
import { useState, useMemo } from 'react';
import axios from '../../../api/axiosInstance.js';
import { PlusIcon, MinusIcon, CheckIcon, SearchIcon, StarIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

export default function ItemGridCart({ restaurantId, menu, favorites, target, onPunched }) {
  const [cat, setCat] = useState('favorites');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); // { menuItemId, name, price, quantity }
  const [placing, setPlacing] = useState(false);

  const categories = useMemo(() => ['favorites', 'all', ...Array.from(new Set((menu || []).map((m) => m.category).filter(Boolean)))], [menu]);
  const shown = useMemo(() => {
    let list = cat === 'favorites' ? favorites : menu;
    if (cat !== 'favorites' && cat !== 'all') list = menu.filter((m) => m.category === cat);
    if (q.trim()) list = (menu).filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()));
    return (list || []).filter((m) => m.isAvailable !== false);
  }, [cat, q, menu, favorites]);

  const qtyOf = (id) => cart.find((c) => c.menuItemId === id)?.quantity || 0;
  const add = (m) => setCart((c) => {
    const i = c.findIndex((x) => x.menuItemId === m._id);
    if (i >= 0) { const n = [...c]; n[i] = { ...n[i], quantity: n[i].quantity + 1 }; return n; }
    return [...c, { menuItemId: m._id, name: m.name, price: m.price, quantity: 1 }];
  });
  const dec = (id) => setCart((c) => c.flatMap((x) => x.menuItemId === id ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x]));
  const total = cart.reduce((s, c) => s + c.price * c.quantity, 0);

  async function punch() {
    if (placing || cart.length === 0) return;
    setPlacing(true);
    try {
      const payload = { items: cart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity, price: c.price })) };
      if (target.tableId) payload.tableId = target.tableId;
      else { payload.orderType = 'counter'; payload.isTakeaway = !!target.isTakeaway; }
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      onPunched?.(data);
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally { setPlacing(false); }
  }

  return (
    <div className="flex h-full">
      <div className="flex-[1.7] p-3 border-r border-gray-200 overflow-y-auto">
        <div className="flex items-center gap-2 mb-2 bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm">
          <SearchIcon className="w-4 h-4 text-gray-400" />
          <input className="flex-1 outline-none" placeholder="Search item" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex gap-2 mb-3 flex-wrap">
          {categories.map((c) => (
            <button key={c} onClick={() => setCat(c)} className={`rounded-full px-3 py-1.5 text-sm font-bold ${cat === c ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>
              {c === 'favorites' ? <span className="flex items-center gap-1"><StarIcon className="w-3.5 h-3.5" /> Favorites</span> : c === 'all' ? 'All' : c}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {shown.map((m) => (
            <button key={m._id} onClick={() => add(m)} className={`relative text-left bg-white rounded-xl overflow-hidden border-2 ${qtyOf(m._id) ? 'border-blue-600' : 'border-gray-200'}`}>
              <div className="h-14 bg-gradient-to-br from-amber-200 to-rose-300" style={m.imageUrl ? { backgroundImage: `url(${m.imageUrl})`, backgroundSize: 'cover' } : undefined} />
              <div className="p-2"><div className="text-[13px] font-semibold leading-tight">{m.name}</div><div className="text-[15px] font-black">{rupee(m.price)}</div></div>
              <span className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center font-black text-xs text-white ${qtyOf(m._id) ? 'bg-blue-600' : 'bg-green-500'}`}>{qtyOf(m._id) || '+'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 p-3 bg-white flex flex-col">
        <div className="font-black text-[15px] mb-2">Cart</div>
        <div className="flex-1 overflow-y-auto">
          {cart.length === 0 && <div className="text-gray-400 text-sm">Tap items to add…</div>}
          {cart.map((c) => (
            <div key={c.menuItemId} className="flex items-center justify-between py-2 border-b border-gray-100">
              <div className="text-sm"><b>{c.name}</b><div className="text-gray-400 text-xs">{rupee(c.price)}</div></div>
              <div className="flex items-center gap-2">
                <button onClick={() => dec(c.menuItemId)} className="w-7 h-7 rounded-lg bg-gray-100 flex items-center justify-center"><MinusIcon className="w-4 h-4" /></button>
                <b>{c.quantity}</b>
                <button onClick={() => add({ _id: c.menuItemId, name: c.name, price: c.price })} className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center"><PlusIcon className="w-4 h-4" /></button>
              </div>
            </div>
          ))}
        </div>
        <div className="border-t-2 border-dashed border-gray-200 pt-2 flex justify-between text-xl font-black"><span>Total</span><span>{rupee(total)}</span></div>
        <button onClick={punch} disabled={placing || cart.length === 0} className="mt-2 w-full bg-green-600 disabled:opacity-50 text-white rounded-2xl py-4 text-lg font-black flex items-center justify-center gap-2">
          <CheckIcon className="w-5 h-5" /> {placing ? 'Punching…' : 'PUNCH · KOT prints'}
        </button>
      </div>
    </div>
  );
}
