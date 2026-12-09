import { useRestaurant } from '../../context/RestaurantContext.jsx';

export default function SpotMapRouteGate({ legacy, spotMap }) {
  const restaurant = useRestaurant();
  return restaurant?.flags?.spotMapOrdering ? spotMap : legacy;
}
