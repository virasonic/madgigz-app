import type { Metadata, Viewport } from "next";
import { Anton, Poppins } from "next/font/google";
import "./globals.css";
import { LocaleProvider } from "@/lib/i18n/LocaleProvider";
import { getLocale } from "@/lib/i18n/server";
import { siteOrigin } from "@/lib/site";
import { StripeModeProvider } from "@/lib/stripe-mode";
import ServiceWorkerRegistrar from "@/components/pwa/ServiceWorkerRegistrar";
import AppDownloadBanner from "@/components/pwa/AppDownloadBanner";
import BootSplash from "@/components/pwa/BootSplash";
import NativeBridge from "@/components/native/NativeBridge";
import UpdateAppNotice from "@/components/native/UpdateAppNotice";
import AttributionCapture from "@/components/analytics/AttributionCapture";

// The brand type (#250): Anton for display, Poppins for everything else -
// headings, labels and body. (Headings were Antonio until feedback on staging
// said it wasn't liked; `font-heading` stays as its own token so the heading
// face can change again in one line of globals.css.) Both are open-licence
// Google fonts that next/font
// downloads at build time and serves from our own origin, so no request ever
// goes to Google from a visitor's browser. Anton ships a single weight.
const anton = Anton({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-anton",
  display: "swap",
});

const poppins = Poppins({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-poppins",
  display: "swap",
});

export const metadata: Metadata = {
  // The app's own origin, so file-based OG/Twitter images (e.g. the /e event
  // card, #172) resolve to madgigz.aurasonic.es. Without it Next infers the
  // wrong Vercel alias (aurasonic.es) and the card 404s for crawlers. siteOrigin
  // never throws, so this is safe at module scope.
  metadataBase: new URL(siteOrigin()),
  // The public pages (landing, Explore, /e, /profile, /for-artists) each set
  // their own localized, keyword-rich title/description; these are only the
  // fallback for anything that doesn't, so keep them on-brand rather than thin.
  title: "MadGigz - Live Gigs & Concerts in Madrid",
  description:
    "Discover live music in Madrid: scroll reels from independent artists and venues near you, and buy tickets in the same swipe.",
  applicationName: "MadGigz",
  // iOS Safari Smart App Banner (the "MadGigz — OPEN" strip). Renders
  // <meta name="apple-itunes-app" content="app-id=6800783921">. Safari-only,
  // and ignored inside our own WKWebView shell, so it never shows in the app.
  itunes: { appId: "6800783921" },
  icons: {
    icon: "/favicon.ico",
    // iOS ignores the manifest's icons for the home screen and uses this one.
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "MadGigz",
    // The app canvas is near-black, so a light status bar keeps the clock and
    // battery readable once the browser chrome is gone.
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#0a0807",
  // Lets the layout extend under the notch and home indicator; the safe-area
  // insets in globals.css keep content clear of both.
  viewportFit: "cover",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  // Server-only env, read here so the whole app can show a soft-launch payment
  // notice. Falls to false (live) if the key is anything but sk_test.
  const stripeTestMode = process.env.STRIPE_SECRET_KEY?.startsWith("sk_test") ?? false;
  return (
    <html
      lang={locale}
      className={`${anton.variable} ${poppins.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <LocaleProvider locale={locale}>
          <StripeModeProvider testMode={stripeTestMode}>{children}</StripeModeProvider>
          {/* Inside LocaleProvider: both read useT for their copy. */}
          <AppDownloadBanner />
          <UpdateAppNotice />
        </LocaleProvider>
        <BootSplash />
        <ServiceWorkerRegistrar />
        <NativeBridge />
        <AttributionCapture />
      </body>
    </html>
  );
}
