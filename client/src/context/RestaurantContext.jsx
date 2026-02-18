import { createContext, useContext } from 'react';

const RestaurantContext = createContext(null);

export function RestaurantProvider({ restaurant, children }) {
  return (
    <RestaurantContext.Provider value={restaurant}>
      {children}
    </RestaurantContext.Provider>
  );
}

export function useRestaurant() {
  return useContext(RestaurantContext);
}
