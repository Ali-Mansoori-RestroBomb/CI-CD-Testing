import { useState, useEffect, useRef, useCallback } from 'react';

const MAX_NUDGES = 3;
const FIRST_NUDGE_DELAY_MS = 2000;
const INDIA_TZ = 'Asia/Kolkata';

/** Get India-local time of day, month name, and weather/season context for greeting. */
function getIndiaGreetingContext() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-IN', { timeZone: INDIA_TZ, hour: 'numeric', hour12: false, month: 'long' });
  const parts = formatter.formatToParts(now);
  let hour = 12;
  let monthName = '';
  for (const p of parts) {
    if (p.type === 'hour') hour = parseInt(p.value, 10);
    if (p.type === 'month') monthName = p.value;
  }
  if (Number.isNaN(hour)) hour = 12;
  let timeOfDay = 'evening';
  if (hour >= 5 && hour < 12) timeOfDay = 'morning';
  else if (hour >= 12 && hour < 17) timeOfDay = 'afternoon';
  else if (hour >= 17 && hour < 21) timeOfDay = 'evening';
  else timeOfDay = 'night';

  const month = now.getMonth(); // 0-11, JS uses local but we use India month name already
  let weatherLine = '';
  if (['November', 'December', 'January', 'February'].includes(monthName)) {
    weatherLine = `It's a pleasant ${monthName} ${timeOfDay}.`;
  } else if (['March', 'April', 'May'].includes(monthName)) {
    weatherLine = `It's a warm ${monthName} ${timeOfDay}.`;
  } else if (['June', 'July', 'August', 'September'].includes(monthName)) {
    weatherLine = `Hope you're keeping cool this ${monthName} ${timeOfDay}.`;
  } else {
    weatherLine = `Lovely ${monthName} ${timeOfDay}.`;
  }

  const greeting = timeOfDay === 'morning' ? 'Good morning!' : timeOfDay === 'afternoon' ? 'Good afternoon!' : timeOfDay === 'evening' ? 'Good evening!' : 'Hi there!';
  return { greeting, weatherLine };
}

/** First nudge on menu: greet (India context) + ask for water preference. Water is ordered immediately. */
function getFirstNudgeIndia() {
  const { greeting, weatherLine } = getIndiaGreetingContext();
  const message = `${greeting} ${weatherLine} Would you like water — Cold or Room temperature?`;
  return {
    message,
    primaryAction: { label: 'Cold', type: 'water_order', cold: true },
    secondaryAction: { label: 'Room temp', type: 'water_order', cold: false },
  };
}

/** Infer meal stage from cart and menu for waiter flow. */
function getStage(cart, menu, orderResult) {
  if (orderResult?._id) return 'has_order_placed';
  if (!cart?.length) return 'empty';
  const categories = getCartCategories(cart, menu);
  const catLower = categories.map((c) => c.toLowerCase());
  const hasMain = catLower.some(
    (c) =>
      c.includes('main') ||
      c.includes('mains') ||
      c.includes('curry') ||
      c.includes('curries') ||
      c.includes('biryani') ||
      c.includes('rice') ||
      (c.includes('bread') && !c.includes('starter'))
  );
  if (hasMain) return 'has_mains';
  return 'starters_only';
}

/** Get unique categories for cart items by matching to menu. Exported for use in menuChat calls. */
export function getCartCategories(cart, menu) {
  if (!cart?.length || !menu?.items?.length) return [];
  const byId = new Map(menu.items.map((i) => [i._id?.toString?.() ?? i._id, i]));
  const byName = new Map(menu.items.map((i) => [i.name?.toLowerCase?.() ?? '', i]));
  const cats = new Set();
  cart.forEach((line) => {
    const id = line.menuItemId?.toString?.() ?? line._id?.toString?.();
    const item = byId.get(id) || byName.get((line.name || '').toLowerCase());
    if (item?.category) cats.add(item.category);
  });
  return [...cats];
}

const SEGMENT_NUDGE_MESSAGES = {
  cafe: {
    empty: "Not sure what to try? Let me suggest our favourites ☕",
    starters_only: "Lovely choice! Would you like something to drink alongside?",
    has_mains: "How about a sweet treat or a warm drink to go with that?",
    beverages_only: "A fresh croissant or muffin would go perfectly with that!",
    has_order_placed: "While you wait — maybe a pastry or another drink? 😊",
  },
  qsr: {
    empty: "Hungry? Let me help you build the perfect meal! 🍔",
    starters_only: "Want to make it a meal? Add a drink or side!",
    has_mains: "Add fries or a drink to complete your meal!",
    beverages_only: "Grab a snack to go with your drink!",
    has_order_placed: "While you wait — add a side or dessert!",
  },
};

/** Build nudge message and prompt by stage (meal journey). */
function getNudgeForStage(stage, cart, menu, segment) {
  const cartNames = (cart || []).map((c) => c.name).filter(Boolean);
  const list = cartNames.length > 0 ? cartNames.join(', ') : 'some items';

  const segMessages = segment ? SEGMENT_NUDGE_MESSAGES[segment] : null;
  const segMsg = segMessages?.[stage];

  switch (stage) {
    case 'empty':
      return {
        message: segMsg || "Not sure what to order? I can suggest something based on what others love 🔥",
        prompt: "What do most people order here? Give me your top 3 picks.",
      };
    case 'starters_only':
      return {
        message: segMsg || "You've got some starters. Would you like a main course or a drink to go with them?",
        prompt: `I have ${list} in my cart. Suggest a main course or a beverage that goes well with these.`,
      };
    case 'has_mains':
      return {
        message: segMsg || "How about a side or a cold drink to go with your main?",
        prompt: `I have ${list} in my cart. Suggest a side dish or a beverage to go with my main.`,
      };
    case 'has_order_placed':
      return {
        message: segMsg || "While you wait — how about a dessert or drink? 😊",
        prompt: "My order is in. Suggest a dessert or drink I can add while I wait.",
      };
    default:
      return {
        message: segMsg || "Want a suggestion to round out your meal?",
        prompt: `I have ${list} in my cart. What else should I order?`,
      };
  }
}

const SEARCH_ABANDONMENT_DELAY_MS = 15000;

/**
 * Drives the proactive waiter nudge logic (meal-journey aware).
 * Returns { nudge, nudgeCount, dismiss, silence }.
 *
 * @param {{ cart: Array, menu: object|null, orderResult: object|null, menuChatOpen: boolean, searchResultShownAt: number|null }} opts
 */
export function useWaiterNudge({ cart, menu, orderResult, menuChatOpen, searchResultShownAt, segment }) {
  const [nudge, setNudge] = useState(null);
  const [silenced, setSilenced] = useState(false);

  // Use refs so timer callbacks always read latest values without re-creating timers.
  const nudgeCountRef = useRef(0);
  const silencedRef = useRef(false);
  const menuChatOpenRef = useRef(menuChatOpen);
  const cartRef = useRef(cart);
  const menuRef = useRef(menu);
  const orderResultRef = useRef(orderResult);
  const prevCartLenRef = useRef(0);
  const lastOrderIdRef = useRef(null);
  const searchResultShownAtRef = useRef(searchResultShownAt);
  const segmentRef = useRef(segment);
  const fired = useRef({ firstVisit: false, idle: false, firstAdd: false, preCheckout: false, postOrder: false, searchAbandonment: false });

  useEffect(() => { menuRef.current = menu; }, [menu]);
  useEffect(() => { orderResultRef.current = orderResult; }, [orderResult]);
  useEffect(() => { silencedRef.current = silenced; }, [silenced]);
  useEffect(() => { menuChatOpenRef.current = menuChatOpen; }, [menuChatOpen]);
  useEffect(() => { cartRef.current = cart; }, [cart]);
  useEffect(() => { searchResultShownAtRef.current = searchResultShownAt; }, [searchResultShownAt]);
  useEffect(() => { segmentRef.current = segment; }, [segment]);

  const canFire = () =>
    !silencedRef.current &&
    nudgeCountRef.current < MAX_NUDGES &&
    !menuChatOpenRef.current;

  const fireNudge = useCallback((message, primaryAction, secondaryAction) => {
    if (!canFire()) return;
    nudgeCountRef.current += 1;
    setNudge({ message, primaryAction, secondaryAction });
  }, []);

  const dismiss = useCallback(() => setNudge(null), []);

  const silence = useCallback(() => {
    silencedRef.current = true;
    setSilenced(true);
    setNudge(null);
  }, []);

  // ── Trigger 0: First nudge 2 s after landing on menu (India greeting + water) ──
  useEffect(() => {
    if (!menu || fired.current.firstVisit) return;
    const t = setTimeout(() => {
      if (fired.current.firstVisit || silencedRef.current) return;
      if (cartRef.current.length > 0) return;
      if (nudgeCountRef.current >= MAX_NUDGES) return;
      if (menuChatOpenRef.current) return;
      fired.current.firstVisit = true;
      const { message, primaryAction, secondaryAction } = getFirstNudgeIndia();
      nudgeCountRef.current += 1;
      setNudge({ message, primaryAction, secondaryAction });
    }, FIRST_NUDGE_DELAY_MS);
    return () => clearTimeout(t);
  }, [menu]);

  // ── Trigger 1: Idle 25 s with empty cart (skip if first-visit nudge already shown) ──
  useEffect(() => {
    if (fired.current.idle) return;
    const t = setTimeout(() => {
      if (!fired.current.idle && cartRef.current.length === 0) {
        fired.current.idle = true;
        const { message, prompt } = getNudgeForStage('empty', [], menuRef.current, segmentRef.current);
        fireNudge(
          message,
          { label: 'Show me!', type: 'chat', prompt },
          { label: 'No thanks', type: 'dismiss' }
        );
      }
    }, 25000);
    return () => clearTimeout(t);
  }, []);

  // ── Trigger 2: First item added to cart (stage-aware message + prompt) ──
  useEffect(() => {
    const prevLen = prevCartLenRef.current;
    prevCartLenRef.current = cart.length;
    if (!fired.current.firstAdd && prevLen === 0 && cart.length > 0) {
      const t = setTimeout(() => {
        if (!fired.current.firstAdd && cartRef.current.length > 0) {
          fired.current.firstAdd = true;
          const stage = getStage(cartRef.current, menuRef.current, orderResultRef.current);
          const { message, prompt } = getNudgeForStage(stage, cartRef.current, menuRef.current, segmentRef.current);
          fireNudge(
            message,
            { label: 'Yes please!', type: 'chat', prompt },
            { label: 'Maybe later', type: 'dismiss' }
          );
        }
      }, 3000);
      return () => clearTimeout(t);
    }
  }, [cart.length]);

  // ── Trigger 3: Pre-checkout — cart has exactly 1 item for 8 s (stage-aware) ──
  useEffect(() => {
    if (fired.current.preCheckout || cart.length !== 1) return;
    const t = setTimeout(() => {
      if (!fired.current.preCheckout && cartRef.current.length === 1) {
        fired.current.preCheckout = true;
        const stage = getStage(cartRef.current, menuRef.current, orderResultRef.current);
        const { message, prompt } = getNudgeForStage(stage, cartRef.current, menuRef.current, segmentRef.current);
        fireNudge(
          message,
          { label: 'Yes, suggest!', type: 'chat', prompt },
          { label: 'No thanks', type: 'dismiss' }
        );
      }
    }, 8000);
    return () => clearTimeout(t);
  }, [cart.length]);

  // ── Trigger 4: Post-order — 45 s after order placed (bypasses MAX_NUDGES so it always shows once) ──
  useEffect(() => {
    const id = orderResult?._id;
    if (!id || fired.current.postOrder || lastOrderIdRef.current === id) return;
    lastOrderIdRef.current = id;
    const t = setTimeout(() => {
      if (!fired.current.postOrder && !silencedRef.current) {
        fired.current.postOrder = true;
        nudgeCountRef.current += 1;
        const { message, prompt } = getNudgeForStage('has_order_placed', cartRef.current, menuRef.current, segmentRef.current);
        setNudge({
          message,
          primaryAction: { label: 'Show me!', type: 'chat', prompt },
          secondaryAction: { label: "I'm good", type: 'dismiss' },
        });
      }
    }, 45 * 1000);
    return () => clearTimeout(t);
  }, [orderResult?._id]);

  // ── Trigger 5: Search abandonment — 15 s after search results shown, no add ──
  useEffect(() => {
    const at = searchResultShownAt;
    if (at == null || fired.current.searchAbandonment) return;
    const t = setTimeout(() => {
      if (fired.current.searchAbandonment) return;
      if (!canFire()) return;
      fired.current.searchAbandonment = true;
      fireNudge(
        "Didn't find what you wanted? Tell me what you're in the mood for!",
        { label: 'Tell me', type: 'chat', prompt: '' },
        { label: 'No thanks', type: 'dismiss' }
      );
    }, SEARCH_ABANDONMENT_DELAY_MS);
    return () => clearTimeout(t);
  }, [searchResultShownAt]);

  return { nudge, nudgeCount: nudgeCountRef.current, dismiss, silence };
}
