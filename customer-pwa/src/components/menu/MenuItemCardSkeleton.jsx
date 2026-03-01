/**
 * Shimmer skeleton matching MenuItemCard layout (image left, content right).
 */
export default function MenuItemCardSkeleton() {
  return (
    <div className="rounded-xl border border-gray-100 p-4 shadow-sm sm:p-5">
      <div className="flex gap-4">
        <div className="h-32 w-32 shrink-0 rounded-xl skeleton sm:h-32 sm:w-32" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="skeleton h-5 w-3/4" />
          <div className="flex gap-1.5">
            <div className="skeleton h-4 w-12 rounded" />
            <div className="skeleton h-4 w-16 rounded" />
            <div className="skeleton h-4 w-14 rounded" />
          </div>
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-[85%]" />
          <div className="skeleton h-5 w-16" />
          <div className="skeleton h-10 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
