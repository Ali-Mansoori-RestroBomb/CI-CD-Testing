import { Instrument_Sans, Tiro_Devanagari_Hindi, Anton } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import PreviewBanner from "../components/site/PreviewBanner";
import { isPreview } from "../lib/preview.js";
//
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
  description: "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. From ₹6,500 a year, quoted per outlet. No app download needed.",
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
    description: "QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. From ₹6,500 a year, quoted per outlet. No app download.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "RestroBomb — the restaurant OS with a brain" }],
    type: "website",
    siteName: "RestroBomb",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI",
    description: "QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. From ₹6,500 a year, quoted per outlet.",
    images: ["/og.png"],
  },
  alternates: {
    canonical: "/",
  },
  // Next renders this as <meta name="google-site-verification" ...> in <head>,
  // which is what Search Console's HTML-tag method looks for.
  verification: {
    google: "oVBM8WHcroHJYVxPFa1Uq1ooiHLtbGhHdoCjdHQ_KPE",
  },
  // The preview site must never be indexed (see lib/preview.js).
  ...(isPreview() ? { robots: { index: false, follow: false } } : {}),
};

export default function RootLayout({ children }) {
  // Preview builds show drafts: a banner says so, and no analytics run —
  // editors checking a draft are not visitors.
  const preview = isPreview();
  return (
    <html lang="en" className={`scroll-smooth ${instrumentSans.variable} ${tiroDeva.variable} ${anton.variable}`}>
      <body className="bg-void text-hi font-sans antialiased">
        {preview && <PreviewBanner />}
        {children}
        {!preview && (
          <>
            <Script
              defer
              data-domain="restrobomb.com"
              src="https://plausible.io/js/script.js"
              strategy="afterInteractive"
            />
            {/* Google Analytics 4. `afterInteractive` is next/script's equivalent of
                the snippet's `async` — Next owns the loading, so the attribute is
                not repeated here. Runs alongside Plausible, not instead of it. */}
            <Script
              src="https://www.googletagmanager.com/gtag/js?id=G-V5CKS4VCMM"
              strategy="afterInteractive"
            />
            <Script id="ga4" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-V5CKS4VCMM');`}
            </Script>
          </>
        )}
      </body>
    </html>
  );
}
