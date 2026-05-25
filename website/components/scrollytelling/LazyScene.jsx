"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Defers mounting of a scrollytelling scene until the user scrolls within
 * ~one viewport of it. ALSO unmounts the scene if the user scrolls more
 * than ~two viewports past it — frees memory + drops the motion-value
 * subscribers for scenes the user is no longer near.
 *
 * The placeholder reserves the section's vertical space so layout doesn't
 * shift when the real scene mounts or unmounts.
 */
export default function LazyScene({ height = "200vh", children }) {
  const ref = useRef(null);
  const [mount, setMount] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const { isIntersecting, boundingClientRect } = entry;
        if (isIntersecting) {
          // Within the rootMargin window — mount
          setMount(true);
        } else if (boundingClientRect.bottom < -window.innerHeight * 2) {
          // User scrolled past it more than 2 viewports — unmount to recover
          // memory + drop motion-value subscribers
          setMount(false);
        }
      },
      { rootMargin: "150% 0px 150% 0px" }
    );

    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div ref={ref} style={{ minHeight: mount ? undefined : height }}>
      {mount ? children : null}
    </div>
  );
}
