import { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';

export default function BottomNav({ cartCount = 0, sessionBasePath = '' }) {
  const [cartBump, setCartBump] = useState(false);
  useEffect(() => {
    if (cartCount > 0) {
      setCartBump(true);
      const t = setTimeout(() => setCartBump(false), 400);
      return () => clearTimeout(t);
    }
  }, [cartCount]);

  const base = 'flex flex-col items-center justify-center gap-0.5 py-2 px-3 text-[11px] font-medium transition-all duration-200 active:scale-95';
  const active = 'text-primary-600';
  const inactive = 'text-gray-500 hover:text-gray-700';
  const toMenu = sessionBasePath ? `${sessionBasePath}/menu` : 'menu';
  const toOrders = sessionBasePath ? `${sessionBasePath}/orders` : 'orders';
  const toCart = sessionBasePath ? `${sessionBasePath}/cart` : 'cart';
  const toMore = sessionBasePath ? `${sessionBasePath}/more` : 'more';

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-20 border-t border-gray-200 bg-white/95 backdrop-blur-md safe-area-inset-bottom"
      role="navigation"
      aria-label="Main"
    >
      <div className="mx-auto flex max-w-2xl items-stretch justify-around">
        <NavLink
          to={toMenu}
          end
          className={({ isActive }) => `${base} relative ${isActive ? active : inactive}`}
          aria-label="Menu"
        >
          {({ isActive }) => (
            <span className="relative flex flex-col items-center">
              {isActive ? (
                <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z" />
                </svg>
              ) : (
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              )}
              <span>Menu</span>
              {isActive && <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-primary-600" aria-hidden />}
            </span>
          )}
        </NavLink>
        <NavLink
          to={toOrders}
          className={({ isActive }) => `${base} relative ${isActive ? active : inactive}`}
          aria-label="Orders"
        >
          {({ isActive }) => (
            <span className="relative flex flex-col items-center">
              {isActive ? (
                <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              ) : (
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
              )}
              <span>Orders</span>
              {isActive && <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-primary-600" aria-hidden />}
            </span>
          )}
        </NavLink>
        <NavLink
          to={toCart}
          className={({ isActive }) => `${base} relative ${isActive ? active : inactive}`}
          aria-label="Cart"
        >
          {({ isActive }) => (
            <span className="relative flex flex-col items-center">
              <span className={`relative inline-block ${cartBump && cartCount > 0 ? 'animate-cart-bump' : ''}`}>
                {isActive ? (
                  <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path d="M18 6h-2c0-2.21-1.79-4-4-4S8 3.79 8 6H6c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-6-2c1.1 0 2 .9 2 2h-4c0-1.1.9-2 2-2zm6 16H6V8h2v2c0 .55.45 1 1 1s1-.45 1-1V8h4v12z" />
                  </svg>
                ) : (
                  <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                  </svg>
                )}
                {cartCount > 0 && (
                  <span
                    className="absolute -right-2 -top-0.5 flex min-h-[20px] min-w-[20px] items-center justify-center rounded-full bg-primary-600 px-1.5 py-0.5 text-[11px] font-bold text-white"
                    aria-hidden
                  >
                    {cartCount > 99 ? '99+' : cartCount}
                  </span>
                )}
              </span>
              <span>Cart</span>
              {isActive && <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-primary-600" aria-hidden />}
            </span>
          )}
        </NavLink>
        <NavLink
          to={toMore}
          className={({ isActive }) => `${base} relative ${isActive ? active : inactive}`}
          aria-label="More"
        >
          {({ isActive }) => (
            <span className="relative flex flex-col items-center">
              {isActive ? (
                <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                </svg>
              ) : (
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                </svg>
              )}
              <span>More</span>
              {isActive && <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-primary-600" aria-hidden />}
            </span>
          )}
        </NavLink>
      </div>
    </nav>
  );
}
