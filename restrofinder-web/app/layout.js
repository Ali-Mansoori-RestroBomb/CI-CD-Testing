import { Bricolage_Grotesque, Hanken_Grotesk, Permanent_Marker } from "next/font/google";
import "./globals.css";
// Display — characterful, oversized poster headlines (Gen-Z, not generic)
const display = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
  variable: "--font-bricolage",
  display: "swap",
});
// Body — clean, friendly grotesque
const body = Hanken_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-hanken",
  display: "swap",
});
// Sticker/marker — Hinglish scrawl accents, used sparingly
const marker = Permanent_Marker({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-marker",
  display: "swap",
});

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export const metadata = {
  metadataBase: new URL(SITE),
  title: "RestroFinder — Mumbai's Honest Restaurant Finder · No Paid Rankings",
  description:
    "Find where Mumbai actually loves to eat — ranked by real reviews, never by who paid. Search by craving, vibe or area, in English or Hinglish. Hidden gems, group decisions, zero sponsored spots. RestroFinder by RestroBomb.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "RestroFinder — Nobody pays to be #1 here.",
    description: "Mumbai's honest restaurant finder. Ranked by genuine love, never ad spend.",
    url: SITE,
    siteName: "RestroFinder",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroFinder — Nobody pays to be #1 here.",
    description: "Mumbai's honest restaurant finder. No paid rankings.",
  },
};
// CI-CD Trigger for CMS
export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${body.variable} ${marker.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
