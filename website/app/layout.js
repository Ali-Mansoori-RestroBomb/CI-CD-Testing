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
  title: "RestroBomb — Your Restaurant, Digitally Supercharged",
  description:
    "QR table ordering, AI menu chat, real-time kitchen display. One platform for modern restaurants.",
  openGraph: {
    title: "RestroBomb",
    description:
      "QR table ordering, AI menu chat, real-time kitchen display. One platform for modern restaurants.",
    images: ["/logo-dark.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroBomb — Your Restaurant, Digitally Supercharged",
    description:
      "QR table ordering, AI menu chat, real-time kitchen display. One platform for modern restaurants.",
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
