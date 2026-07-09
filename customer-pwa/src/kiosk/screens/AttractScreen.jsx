/**
 * AttractScreen — full-screen idle/kiosk-brand screen.
 *
 * Any tap anywhere starts the order flow. Shows the restaurant name and a
 * tagline so the kiosk reads as branded rather than a generic prompt.
 */
export default function AttractScreen({ restaurant, onStart }) {
  return (
    <button
      type="button"
      data-testid="kiosk-attract"
      onClick={onStart}
      className="flex min-h-screen w-full flex-col items-center justify-center gap-3 bg-gradient-to-b from-primary-700 via-gray-900 to-gray-950 px-6 text-center text-white"
    >
      <p className="text-4xl font-black tracking-tight sm:text-6xl">
        {restaurant?.name || 'Welcome'}
      </p>
      <p className="text-lg text-primary-200 sm:text-xl">Order here, fresh and fast</p>
      <div className="mt-12 rounded-2xl bg-primary-500 px-10 py-6 text-xl font-extrabold tracking-wide text-gray-950 shadow-widget sm:text-2xl">
        TAP ANYWHERE TO ORDER
      </div>
    </button>
  );
}
