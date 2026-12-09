import MobileSheet from './MobileSheet.jsx';

/**
 * "More" tab target: the full grouped navigation in a bottom sheet.
 * Content is passed in (AppLayout's existing mobileSidebarContent) so there is
 * exactly one nav-rendering path.
 */
export default function MoreSheet({ open, onClose, children }) {
  return (
    <MobileSheet open={open} onClose={onClose} title="Menu" ariaLabel="All navigation">
      <div className="pb-2">{children}</div>
    </MobileSheet>
  );
}
