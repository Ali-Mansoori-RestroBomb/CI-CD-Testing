/**
 * Does this outlet use a kitchen screen?
 *
 * Some outlets work from printed tickets only — for them the pickup board is dead
 * weight: a tab counter staff wander into, and a sidebar item reading "Pickup Board"
 * for a cafe that has no pickup board.
 *
 * Reads `settings.kitchen.mode`, which has been on the model and saved by the
 * settings PATCH all along without anything reading it.
 *
 * Only the explicit 'kot_only' turns the display off. A missing setting, an
 * unloaded restaurant, or a value we do not recognise all mean ON — every outlet
 * that exists today is in that state, and defaulting the other way would blank
 * every kitchen screen in the estate the moment this deploys.
 */
export function kitchenDisplayEnabled(restaurant) {
  return restaurant?.settings?.kitchen?.mode !== 'kot_only';
}
