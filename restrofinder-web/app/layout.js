import { Playfair_Display, Inter } from "next/font/google";
import "./globals.css";

const playfair = Playfair_Display({ subsets: ["latin"], weight: ["400","500","600","700"], variable: "--font-playfair", display: "swap" });
const inter = Inter({ subsets: ["latin"], weight: ["300","400","500","600","700"], variable: "--font-inter", display: "swap" });

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export const metadata = {
  metadataBase: new URL(SITE),
  title: "RestroFinder — Mumbai's Honest Restaurant Finder · No Paid Rankings",
  description: "Find where Mumbai actually loves to eat — ranked by real reviews, never by who paid. Search by craving, vibe or area, in English or Hinglish. Hidden gems, group decisions, zero sponsored spots. RestroFinder by RestroBomb.",
  alternates: { canonical: "/" },
  openGraph: { title: "RestroFinder — Nobody pays to be #1 here.", description: "Mumbai's honest restaurant finder. Ranked by genuine love, never ad spend.", url: SITE, siteName: "RestroFinder", type: "website" },
  twitter: { card: "summary_large_image", title: "RestroFinder — Nobody pays to be #1 here.", description: "Mumbai's honest restaurant finder. No paid rankings." },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${playfair.variable} ${inter.variable}`}>
      <body>{children}</body>
    </html>
  );
}
