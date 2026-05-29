export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function jitter(min: number, max: number): number {
  const span = max - min;
  const frac = (Date.now() % 1000) / 1000;
  return Math.round(min + frac * span);
}

export function waitForElement(selector: string, timeoutMs: number): Promise<Element | null> {
  return new Promise((resolve) => {
    const existing = document.querySelector(selector);
    if (existing) return resolve(existing);

    let settled = false;
    const finish = (val: Element | null) => {
      if (!settled) {
        settled = true;
        obs.disconnect();
        clearTimeout(timer);
        resolve(val);
      }
    };

    const obs = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) finish(el);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    const timer = setTimeout(() => finish(document.querySelector(selector)), timeoutMs);
  });
}
