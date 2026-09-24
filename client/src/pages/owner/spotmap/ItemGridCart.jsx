// client/src/pages/owner/spotmap/ItemGridCart.jsx
import { useState, useMemo, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { PlusIcon, MinusIcon, CheckIcon, SearchIcon, StarIcon } from './spotIcons.jsx';
import { getDeviceId } from '../../../services/offlineDevice.js';
import useCartHandoff from '../../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../../services/cartHandoff.js';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

/* Inline SVG — X (close/remove) icon, no emoji */
function XIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export default function ItemGridCart({ restaurantId, menu, favorites, presetCharges = [], target, onPunched }) {
  const [cat, setCat] = useState('favorites');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); // { menuItemId, name, price, quantity }
  const [charges, setCharges] = useState([]); // { name, amount }
  const [showChargePanel, setShowChargePanel] = useState(false);
  const [adHocName, setAdHocName] = useState('');
  const [adHocAmount, setAdHocAmount] = useState('');
  const [placing, setPlacing] = useState(false);
  const placingRef = useRef(false); // synchronous in-flight guard (offline resolves before `placing` commits)

  /**
   * The cart travels to the hub when the network drops mid-order, and comes back
   * out of the URL fragment on arrival — the switch is automatic and has no
   * countdown, so without this a captain loses whatever they had typed.
   * Charges ride along too: they are punched with the order, not after it.
   */
  useCartHandoff(
    CART_SURFACES.spotMapCart,
    { items: cart, charges },
    useCallback((handed) => {
      setCart(handed.items || []);
      setCharges(Array.isArray(handed.charges) ? handed.charges : []);
    }, []),
  );

  const categories = useMemo(() => ['favorites', 'all', ...Array.from(new Set((menu || []).map((m) => m.category).filter(Boolean)))], [menu]);
  const shown = useMemo(() => {
    let list = cat === 'favorites' ? favorites : menu;
    if (cat !== 'favorites' && cat !== 'all') list = menu.filter((m) => m.category === cat);
    if (q.trim()) list = (menu).filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()));
    // Keep out-of-stock items visible (rendered disabled) rather than hiding them.
    return (list || []);
  }, [cat, q, menu, favorites]);

  const qtyOf = (id) => cart.find((c) => c.menuItemId === id)?.quantity || 0;
  const add = (m) => setCart((c) => {
    const i = c.findIndex((x) => x.menuItemId === m._id);
    if (i >= 0) { const n = [...c]; n[i] = { ...n[i], quantity: n[i].quantity + 1 }; return n; }
    return [...c, { menuItemId: m._id, name: m.name, price: m.price, quantity: 1 }];
  });
  const dec = (id) => setCart((c) => c.flatMap((x) => x.menuItemId === id ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x]));
  const itemsTotal = cart.reduce((s, c) => s + c.price * c.quantity, 0);
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const total = itemsTotal + chargesTotal;

  function addPresetCharge(p) {
    const amount = p.type === 'percent' ? Math.round(itemsTotal * p.value) / 100 : p.value;
    setCharges((c) => [...c, { name: p.name, amount }]);
    setShowChargePanel(false);
  }

  function addAdHocCharge() {
    const name = adHocName.trim();
    const amount = Number(adHocAmount);
    if (!name || !amount) return;
    setCharges((c) => [...c, { name, amount }]);
    setAdHocName('');
    setAdHocAmount('');
    setShowChargePanel(false);
  }

  function removeCharge(idx) {
    setCharges((c) => c.filter((_, i) => i !== idx));
  }

  async function punch() {
    if (placingRef.current || placing || cart.length === 0) return;
    placingRef.current = true;
    setPlacing(true);
    try {
      const payload = { items: cart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity, price: c.price })) };
      if (target.tableId) payload.tableId = target.tableId;
      else { payload.orderType = 'counter'; payload.isTakeaway = !!target.isTakeaway; }
      if (charges.length) payload.charges = charges.map((c) => ({ name: c.name, amount: c.amount }));
      // Which till rang this. Counter orders share one table, so the device is the
      // only thing that can tell the Main counter from the Toy shop when the bill
      // needs to print at the right one.
      payload.deviceId = getDeviceId();
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      setCharges([]);
      onPunched?.(data);
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally { placingRef.current = false; setPlacing(false); }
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
          {shown.map((m) => {
            const soldOut = m.isAvailable === false;
            return (
            <button
              key={m._id}
              onClick={() => { if (!soldOut) add(m); }}
              disabled={soldOut}
              aria-disabled={soldOut}
              className={`relative text-left bg-white rounded-xl overflow-hidden border-2 ${qtyOf(m._id) ? 'border-blue-600' : 'border-gray-200'} ${soldOut ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              <div className="h-14 bg-gradient-to-br from-amber-200 to-rose-300" style={m.imageUrl ? { backgroundImage: `url(${m.imageUrl})`, backgroundSize: 'cover' } : undefined} />
              <div className="p-2"><div className="text-[13px] font-semibold leading-tight">{m.name}</div><div className="text-[15px] font-black">{rupee(m.price)}</div></div>
              {soldOut ? (
                <span className="absolute top-1.5 right-1.5 rounded-full bg-gray-800 text-white text-[10px] font-bold px-2 py-0.5">Out of stock</span>
              ) : (
                <span className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center font-black text-xs text-white ${qtyOf(m._id) ? 'bg-blue-600' : 'bg-green-500'}`}>{qtyOf(m._id) || '+'}</span>
              )}
            </button>
            );
          })}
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

        {/* Add charge button + panel */}
        <div className="mt-2">
          {!showChargePanel && (
            <button
              onClick={() => setShowChargePanel(true)}
              className="flex items-center gap-1.5 text-sm font-semibold text-blue-600 border border-blue-200 rounded-lg px-3 py-1.5 bg-blue-50 w-full justify-center"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              Add charge
            </button>
          )}
          {showChargePanel && (
            <div className="border border-gray-200 rounded-xl p-2 bg-gray-50">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-gray-600 uppercase tracking-wide">Add charge</span>
                <button onClick={() => setShowChargePanel(false)} className="text-gray-400 hover:text-gray-600"><XIcon className="w-4 h-4" /></button>
              </div>
              {/* Preset charge buttons */}
              {presetCharges.filter((p) => p.enabled !== false && (p.autoApplyTo || 'none') === 'none').map((p, i) => (
                <button
                  key={i}
                  onClick={() => addPresetCharge(p)}
                  className="w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-blue-50 flex justify-between items-center mb-1"
                >
                  <span className="font-medium">{p.name}</span>
                  <span className="text-gray-500 text-xs">{p.type === 'percent' ? `${p.value}%` : rupee(p.value)}</span>
                </button>
              ))}
              {/* Ad-hoc charge form */}
              <div className="flex gap-1.5 mt-1">
                <input
                  className="flex-1 border border-gray-200 rounded-lg px-2 py-1 text-sm outline-none"
                  placeholder="Name"
                  value={adHocName}
                  onChange={(e) => setAdHocName(e.target.value)}
                />
                <input
                  className="w-16 border border-gray-200 rounded-lg px-2 py-1 text-sm outline-none"
                  placeholder="Amt"
                  type="number"
                  value={adHocAmount}
                  onChange={(e) => setAdHocAmount(e.target.value)}
                />
                <button
                  onClick={addAdHocCharge}
                  className="bg-blue-600 text-white rounded-lg px-2 py-1 text-sm font-bold"
                >
                  <PlusIcon className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Added charges list */}
        {charges.length > 0 && (
          <div className="mt-2 space-y-1">
            {charges.map((c, i) => (
              <div key={i} className="flex items-center justify-between text-sm text-gray-700">
                <span>{c.name}</span>
                <div className="flex items-center gap-1">
                  <span className="font-semibold">{rupee(c.amount)}</span>
                  <button onClick={() => removeCharge(i)} className="text-gray-400 hover:text-red-500 ml-1">
                    <XIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t-2 border-dashed border-gray-200 pt-2 flex justify-between text-xl font-black mt-2"><span>Total</span><span>{rupee(total)}</span></div>
        <button onClick={punch} disabled={placing || cart.length === 0} className="mt-2 w-full bg-green-600 disabled:opacity-50 text-white rounded-2xl py-4 text-lg font-black flex items-center justify-center gap-2">
          <CheckIcon className="w-5 h-5" /> {placing ? 'Punching…' : 'PUNCH · KOT prints'}
        </button>
      </div>
    </div>
  );
}
