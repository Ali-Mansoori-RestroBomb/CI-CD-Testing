export const dynamic = "force-static";

import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OG() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px 96px",
          background: "#FAFAF9",
          color: "#0C0A09",
          fontFamily: "Georgia, serif",
        }}
      >
        <div
          style={{
            fontSize: 20,
            fontWeight: 600,
            color: "#A16207",
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            marginBottom: 32,
          }}
        >
          RestroFinder — by RestroBomb
        </div>
        <div
          style={{
            fontSize: 72,
            fontWeight: 700,
            lineHeight: 1.05,
            color: "#1C1917",
            marginBottom: 28,
          }}
        >
          Nobody pays to be #1 here.
        </div>
        <div
          style={{
            fontSize: 28,
            color: "#44403C",
            lineHeight: 1.5,
            maxWidth: 800,
          }}
        >
          Mumbai&apos;s honest restaurant finder. No paid rankings, ever.
        </div>
        <div
          style={{
            marginTop: 48,
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div style={{ width: 48, height: 2, background: "#A16207" }} />
          <span style={{ fontSize: 18, color: "#A16207", fontWeight: 500 }}>
            restrofinder.com
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
