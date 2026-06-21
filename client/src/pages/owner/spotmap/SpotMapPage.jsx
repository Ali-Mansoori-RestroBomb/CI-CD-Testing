// client/src/pages/owner/spotmap/SpotMapPage.jsx
import { useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { useSpotMapData } from './useSpotMapData.js';
import SpotGrid from './SpotGrid.jsx';
import ItemGridCart from './ItemGridCart.jsx';
import RunningOrderSheet from './RunningOrderSheet.jsx';
import CounterMode from './CounterMode.jsx';

export default function SpotMapPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const restaurant = useRestaurant();
  const presetCharges = restaurant?.settings?.charges || [];
  const { tables, menu, favorites, counterOrders, loading, refresh } = useSpotMapData(restaurantId);
  const [mode, setMode] = useState('spot'); // 'spot' | 'counter'
  const [ordering, setOrdering] = useState(null);   // a table object when punching for a spot
  const [sheet, setSheet] = useState(null);          // a table object for the running-order sheet

  const tab = (m, label) => (
    <button onClick={() => setMode(m)} className={`flex-1 py-3 font-extrabold text-base ${mode === m ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{label}</button>
  );

  function tapSpot(t) {
    if (!t.status || t.status === 'free') setOrdering(t);
    else setSheet(t);
  }
  function afterPunch() { setOrdering(null); refresh(); }

  return (
    <div className="h-[calc(100vh-3.5rem)] flex flex-col p-3">
      <div className="flex max-w-md mx-auto w-full mb-3 border-2 border-gray-300 rounded-2xl overflow-hidden">
        {tab('spot', 'Spot / Fast order')}{tab('counter', 'Counter')}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 rounded-xl p-3">
        {mode === 'counter' ? (
          <div className="h-full bg-white rounded-xl overflow-hidden"><CounterMode restaurantId={restaurantId} menu={menu} favorites={favorites} counterOrders={counterOrders} onPunched={() => refresh()} /></div>
        ) : ordering ? (
          <div className="h-full bg-white rounded-xl overflow-hidden flex flex-col">
            <div className="flex items-center gap-2 p-2 border-b"><button onClick={() => setOrdering(null)} className="text-sm font-bold text-blue-600">Back to map</button><span className="font-black">Spot {ordering.tableNumber}</span></div>
            <div className="flex-1 min-h-0"><ItemGridCart restaurantId={restaurantId} menu={menu} favorites={favorites} presetCharges={presetCharges} target={{ tableId: ordering.tableId }} onPunched={afterPunch} /></div>
          </div>
        ) : loading ? (
          <div className="text-sm text-gray-500">Loading</div>
        ) : (
          <SpotGrid tables={tables} counterOrders={counterOrders} onTapSpot={tapSpot} onNewTakeaway={() => setMode('counter')} onTapToken={() => setMode('counter')} />
        )}
      </div>

      {sheet && <RunningOrderSheet table={sheet} restaurantId={restaurantId} onAddItems={() => { setOrdering(sheet); setSheet(null); }} onBill={() => { setSheet(null); /* Phase 3: open bill */ }} onClose={() => { setSheet(null); refresh(); }} />}
    </div>
  );
}
