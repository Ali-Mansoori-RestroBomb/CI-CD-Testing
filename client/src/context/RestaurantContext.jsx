import { createContext, useContext, useEffect } from 'react';
import { loadLogoPrint } from '../services/logoPrint.js';

const RestaurantContext = createContext({ restaurant: null, refetchRestaurant: () => {} });

export function RestaurantProvider({ restaurant, refetchRestaurant, children }) {
  // Safari/iOS can drop a window.print() call whose click activation lapsed
  // while the FIRST logo fetch was in flight. Warm the (memoised, never-
  // rejecting) cache as soon as we know the store prints via the browser, so
  // by the time someone clicks Print the logo is already there. Agent and
  // bluetooth stores never draw this logo in the browser, so leave them
  // alone — fetching for them would undo the point of moving it off /me.
  useEffect(() => {
    if (restaurant?.settings?.printerType === 'browser_print') {
      loadLogoPrint(restaurant);
    }
  }, [restaurant]);

  return (
    <RestaurantContext.Provider value={{ restaurant, refetchRestaurant: refetchRestaurant || (() => {}) }}>
      {children}
    </RestaurantContext.Provider>
  );
}

export function useRestaurant() {
  const ctx = useContext(RestaurantContext);
  return ctx?.restaurant ?? null;
}

export function useRefetchRestaurant() {
  const ctx = useContext(RestaurantContext);
  return ctx?.refetchRestaurant ?? (() => {});
}
