"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Defers mounting of a scrollytelling scene until the user scrolls within
 * ~one viewport of it. Keeps Scene 01's hydration off the critical path of
 * Scenes 2-8, which together would otherwise blow Lighthouse mobile TBT.
 *
 * The placeholder reserves the section's vertical space so layout doesn't
 * shift when the real scene mounts.
 */
export default function LazyScene({ height = "150vh", children }) {
  const ref = useRef(null);
  const [mount, setMount] = useState(false);

  useEffect(() => {
    if (mount) return;
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMount(true);
          obs.disconnect();
        }
      },
      { rootMargin: "150% 0px 150% 0px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [mount]);

  return (
    <div ref={ref} style={{ minHeight: mount ? undefined : height }}>
      {mount ? children : null}
    </div>
  );
}
