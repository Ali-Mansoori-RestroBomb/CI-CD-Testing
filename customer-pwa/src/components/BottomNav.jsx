import { NavLink } from 'react-router-dom';

export default function BottomNav({ cartCount = 0, sessionBasePath = '' }) {
  const base =
    'flex flex-col items-center justify-center gap-0.5 py-2 px-3 text-xs font-medium transition-all duration-200 active:scale-95';
  const active = 'text-primary-600';
  const inactive = 'text-gray-500 hover:text-gray-700';
  const toMenu = sessionBasePath ? `${sessionBasePath}/menu` : 'menu';
  const toOrders = sessionBasePath ? `${sessionBasePath}/orders` : 'orders';
  const toCart = sessionBasePath ? `${sessionBasePath}/cart` : 'cart';
  const toMore = sessionBasePath ? `${sessionBasePath}/more` : 'more';

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-20 border-t border-gray-200 bg-white safe-area-inset-bottom"
      role="navigation"
      aria-label="Main"
    >
      <div className="mx-auto flex max-w-2xl items-stretch justify-around">
        <NavLink
          to={toMenu}
          end
          className={({ isActive }) =>
            `${base} ${isActive ? active : inactive}`
          }
          aria-label="Menu"
        >
          <svg
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 6h16M4 12h16M4 18h16"
            />
          </svg>
          <span>Menu</span>
        </NavLink>
        <NavLink
          to={toOrders}
          className={({ isActive }) =>
            `${base} ${isActive ? active : inactive}`
          }
          aria-label="Orders"
        >
          <svg
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
            />
          </svg>
          <span>Orders</span>
        </NavLink>
        <NavLink
          to={toCart}
          className={({ isActive }) =>
            `${base} ${isActive ? active : inactive}`
          }
          aria-label="Cart"
        >
          <span className="relative inline-block">
            <svg
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"
              />
            </svg>
            {cartCount > 0 && (
              <span
                className="absolute -right-2 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] font-bold text-white"
                aria-hidden="true"
              >
                {cartCount > 99 ? '99+' : cartCount}
              </span>
            )}
          </span>
          <span>Cart</span>
        </NavLink>
        <NavLink
          to={toMore}
          className={({ isActive }) =>
            `${base} ${isActive ? active : inactive}`
          }
          aria-label="More"
        >
          <svg
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z"
            />
          </svg>
          <span>More</span>
        </NavLink>
      </div>
    </nav>
  );
}
