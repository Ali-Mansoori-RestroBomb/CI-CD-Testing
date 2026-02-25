import { createContext, useContext } from 'react';

const RestaurantContext = createContext({ restaurant: null, refetchRestaurant: () => {} });

export function RestaurantProvider({ restaurant, refetchRestaurant, children }) {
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
