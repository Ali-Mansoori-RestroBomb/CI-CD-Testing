import { Instrument_Sans, Tiro_Devanagari_Hindi, DM_Sans, Anton, Instrument_Serif } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { SegmentProvider } from "../context/SegmentContext";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-sans-src",
  display: "swap",
});

const tiroDeva = Tiro_Devanagari_Hindi({
  subsets: ["devanagari", "latin"],
  weight: "400",
  variable: "--font-deva-src",
  display: "swap",
});

// Kept — Step 1 grep still finds font-serif/font-display/font-heading/font-anton
// consumers across app/components. Task 8 removes these once those pages migrate.
const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

const anton = Anton({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-anton",
  display: "swap",
});

export const metadata = {
  metadataBase: new URL("https://restrobomb.com"),
  title: {
    default: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI Brain",
    template: "%s | RestroBomb",
  },
  description: "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month. No app download needed.",
  keywords: [
    "restaurant billing software India",
    "QR code ordering system for restaurants",
    "restaurant POS software India",
    "restaurant management software India",
    "kitchen display system software",
    "cloud kitchen management software",
    "digital menu for restaurant",
    "contactless ordering system restaurant",
    "restaurant analytics software India",
    "restaurant inventory management software",
    "best POS for small restaurant India",
    "cafe billing software India",
  ],
  openGraph: {
    title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI",
    description: "QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month. No app download.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "RestroBomb — the restaurant OS with a brain" }],
    type: "website",
    siteName: "RestroBomb",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI",
    description: "QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month.",
    images: ["/og.png"],
  },
  alternates: {
    canonical: "/",
  },
  verification: {},
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`scroll-smooth ${instrumentSans.variable} ${tiroDeva.variable} ${dmSans.variable} ${anton.variable} ${instrumentSerif.variable}`}>
      <body className="bg-void text-hi font-sans antialiased">
        <SegmentProvider>{children}</SegmentProvider>
        <Script
          defer
          data-domain="restrobomb.com"
          src="https://plausible.io/js/script.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
