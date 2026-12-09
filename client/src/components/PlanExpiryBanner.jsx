/**
 * Red strip shown when plan expires within 7 days. Renders nothing if no period end or not within window.
 */
const MS_PER_DAY = 86400000;

function daysUntil(endDate) {
  const end = new Date(endDate);
  const now = new Date();
  const diff = end.getTime() - now.getTime();
  return Math.ceil(diff / MS_PER_DAY);
}

export default function PlanExpiryBanner({ restaurant }) {
  const endsAt = restaurant?.plan?.currentPeriodEndsAt;
  if (!endsAt) return null;

  const daysLeft = daysUntil(endsAt);
  if (daysLeft > 7) return null;
  if (daysLeft <= 0) return null; // Expired state handled by Plan Expired block in layout

  const message =
    daysLeft === 1
      ? 'Your plan expires tomorrow. Please renew to avoid disruption.'
      : `Your plan expires in ${daysLeft} days. Please renew to avoid disruption.`;

  return (
    <div
      className="flex w-full items-center justify-center bg-red-600 px-4 py-2 text-center text-sm font-medium text-white"
      role="alert"
    >
      {message}
      {' '}
      <a
        href="mailto:support@restrobomb.com"
        className="ml-1 underline focus:outline-none focus:ring-2 focus:ring-white"
      >
        Contact us
      </a>
    </div>
  );
}
