import { useState, useRef, useEffect } from 'react';
import Badge from '../ui/Badge.jsx';
import VegDot from './VegDot.jsx';
import ItemPlaceholder from './ItemPlaceholder.jsx';
import AvailabilityToggle from './AvailabilityToggle.jsx';
import { restrictionBadge } from '../../utils/serviceTypes.js';

function priceLabel(item) {
  if (item.priceVariants?.length > 0) {
    const shown = item.priceVariants.slice(0, 2).map((v) => `₹${v.price}`).join(' · ');
    const extra = item.priceVariants.length > 2 ? ` +${item.priceVariants.length - 2}` : '';
    return shown + extra;
  }
  return `₹${item.price}`;
}

export default function MenuItemCard({ item, labels, deleteConfirmId, onEdit, onDuplicate, onDelete, onToggle, onReset, onToggleTodaysSpecial }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const on = item.isAvailable !== false;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menuOpen]);

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const openEdit = () => onEdit(item);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openEdit}
      onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEdit(); } }}
      className={`group flex cursor-pointer flex-col rounded-xl border border-gray-200 bg-white shadow-card transition duration-200 hover:shadow-card-hover focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${
        // While the menu is open the card must paint above later cards and the
        // next category section, and must NOT lift on hover: a transform creates a
        // new stacking context that traps the dropdown inside this card, and the
        // shift under the cursor is what looked like flicker.
        menuOpen ? 'relative z-30' : 'motion-safe:hover:-translate-y-0.5'
      } ${
        on ? '' : 'opacity-70'
      }`}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-t-xl bg-surface-50">
        {item.imageUrl ? (
          <img src={item.imageUrl} alt="" loading="lazy" className={`h-full w-full object-cover ${on ? '' : 'opacity-60'}`} />
        ) : (
          <div className={on ? '' : 'opacity-60'} style={{ height: '100%' }}>
            <ItemPlaceholder name={item.name} category={item.category} />
          </div>
        )}
        {!on && (
          <span className="absolute left-2 top-2 rounded-full bg-danger-600 px-2 py-0.5 text-[11px] font-semibold text-white">Off</span>
        )}
        <button
          type="button"
          aria-label={item.isTodaysSpecial ? `Remove ${labels.todaysSpecial}` : `Mark ${labels.todaysSpecial}`}
          aria-pressed={!!item.isTodaysSpecial}
          onClick={stop(() => onToggleTodaysSpecial?.(item))}
          className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 shadow-sm backdrop-blur transition hover:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 before:absolute before:left-1/2 before:top-1/2 before:h-11 before:w-11 before:-translate-x-1/2 before:-translate-y-1/2 before:content-['']"
        >
          <svg viewBox="0 0 20 20" className={`h-5 w-5 ${item.isTodaysSpecial ? 'text-warning-500' : 'text-gray-400'}`} fill={item.isTodaysSpecial ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path strokeLinejoin="round" d="M10 2.5l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.98l-4.7 2.47.9-5.23-3.8-3.7 5.25-.76z" />
          </svg>
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div className="flex items-start gap-1.5">
          <VegDot veg={item.isVeg !== false} className="mt-0.5" />
          <h3 className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-semibold text-gray-900" title={item.name}>{item.name}</h3>
        </div>
        <div className="text-sm font-semibold tabular-nums text-primary-700">{priceLabel(item)}</div>
        <div className="flex flex-wrap gap-1">
          {item.isTodaysSpecial && <Badge variant="warning">{labels.todaysSpecial}</Badge>}
          {item.isChefSpecial && <Badge variant="info">{labels.chefSpecial}</Badge>}
          {item.isLimitedTime && <Badge variant="neutral">LTO{item.limitedUntil ? ` · ${new Date(item.limitedUntil).toLocaleDateString()}` : ''}</Badge>}
          {item.isManualBestseller && <Badge variant="neutral">Bestseller</Badge>}
          {item.isCombo && <Badge variant="info">Combo</Badge>}
          {/* Names the restriction, never a count — "2 channels" would not say which two. */}
          {restrictionBadge(item.serviceTypes) && (
            <Badge variant="neutral">{restrictionBadge(item.serviceTypes)}</Badge>
          )}
          {item.spiceLevel && item.spiceLevel !== 'none' && <Badge variant="neutral">{item.spiceLevel}</Badge>}
          {item.stockTrackingEnabled && (
            <Badge variant={item.stockRemaining <= 0 ? 'danger' : item.stockRemaining < 5 ? 'warning' : 'neutral'}>
              {item.stockRemaining <= 0 ? 'SOLD OUT' : `${item.stockRemaining}/${item.dailyStock}`}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-1 border-t border-gray-100 px-3 py-2">
        <AvailabilityToggle item={item} onToggle={onToggle} onReset={onReset} />
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={stop(() => setMenuOpen((v) => !v))}
            className="relative flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 before:absolute before:left-1/2 before:top-1/2 before:h-11 before:w-11 before:-translate-x-1/2 before:-translate-y-1/2 before:content-['']"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor" aria-hidden="true">
              <circle cx="10" cy="4" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="10" cy="16" r="1.6" />
            </svg>
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-dropdown">
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={stop(() => { setMenuOpen(false); onEdit(item); })}>Edit</button>
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={stop(() => { setMenuOpen(false); onDuplicate(item); })}>Duplicate</button>
              <button role="menuitem" type="button"
                className={`block w-full px-3 py-2 text-left text-sm ${deleteConfirmId === item._id ? 'bg-danger-100 text-danger-700' : 'text-danger-600 hover:bg-danger-50'}`}
                onClick={stop(() => onDelete(item._id))}>
                {deleteConfirmId === item._id ? 'Confirm?' : 'Delete'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
