/**
 * Pinned across the top of every page of the preview site, so a screenshot
 * of a draft can never pass for the live site.
 */
export default function PreviewBanner() {
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[100] bg-amber-400 px-4 py-2 text-center text-sm font-semibold text-black"
    >
      PREVIEW — not live. What you see here is waiting for approval.
    </div>
  );
}
