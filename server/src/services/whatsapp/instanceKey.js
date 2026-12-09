export const PLATFORM_INSTANCE_KEY = 'platform';

export function instanceKeyFor(restaurant) {
  return `restaurant_${restaurant._id}`;
}
