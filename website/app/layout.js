import { Instrument_Sans, DM_Sans } from "next/font/google";
import "./globals.css";
import ClientProviders from "../components/ClientProviders";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-heading",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

export const metadata = {
  title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI",
  description: "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered upselling & analytics. Cafe plans from ₹999/month. Free trial.",
  openGraph: {
    title: "RestroBomb — Restaurant Management Software India",
    description: "QR scan-to-order, real-time kitchen display, AI-powered upselling & analytics. Cafe plans from ₹999/month.",
    images: ["/logo-dark.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI",
    description: "QR scan-to-order, real-time kitchen display, AI-powered upselling & analytics. Cafe plans from ₹999/month.",
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="scroll-smooth">
      <body className={`${instrumentSans.variable} ${dmSans.variable} font-sans antialiased`}>
        <ClientProviders>{children}</ClientProviders>
      </body>
    </html>
  );
}
