/** Day-zero diner screen: store is live, menu not uploaded yet (menuPending). */
export default function MenuComingSoon({ restaurantName }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-semibold text-gray-900">{restaurantName}</h1>
      <p className="mt-3 text-base text-gray-700">Menu coming soon</p>
      <p className="mt-1 text-sm text-gray-500">Please order with staff for now.</p>
    </div>
  );
}
