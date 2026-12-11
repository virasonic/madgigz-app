import Link from "next/link";
import { Wordmark } from "@/components/ui/Wordmark";
import BackButton from "@/components/ui/BackButton";
import LanguageToggle from "@/components/ui/LanguageToggle";
import TopNav from "@/components/ui/TopNav";
import { getServerT } from "@/lib/i18n/server";
import { legalUrl } from "@/lib/legal";
import { createClient } from "@/lib/supabase/server";
import { fetchShellUser } from "@/lib/shell-user";

// The chrome around every page a logged-out stranger can land on from outside:
// the public event page, the landing page, /conciertos-hoy and /for-artists
// (#242). Until this existed each of those drew its own wordmark-plus-one-link
// header and rendered as a 448px phone column in the middle of a monitor - and
// they are precisely the pages Google, WhatsApp and Instagram send desktop
// traffic to. One top bar with the few public destinations, one footer with the
// legal links and the app stores, and the page in between picks its own width.
//
// Phones keep the compact shape they had (wordmark, back chip, sign in). From
// md the header is TopNav - the very same bar the (app) shell draws - so a
// signed-in person moving between Explore and a public event page, or a
// stranger between Tonight and the feed, never changes chrome (#242 round 2).
// The bar needs to know who is looking, so this fetches the session itself
// (fetchShellUser) rather than taking a signedIn flag from the page.

const APP_STORE_URL = "https://apps.apple.com/app/id6800783921";
const PLAY_URL = "https://play.google.com/store/apps/details?id=es.aurasonic.madgigz";

export default async function PublicShell({
  children,
  back = false,
  phoneChrome = true,
}: {
  children: React.ReactNode;
  /** Show the back chip before the wordmark (a signed-in fan arriving from a
   *  notification or a reel has history worth stepping back into). */
  back?: boolean;
  /** Below md, draw the phone header and the footer. The landing page turns
   *  them off: there the phone gets the app's own first screen, which fills
   *  the viewport and scrolls nowhere. From md the chrome is always drawn. */
  phoneChrome?: boolean;
}) {
  const [{ t, locale }, shell] = await Promise.all([
    getServerT(),
    createClient().then(fetchShellUser),
  ]);
  const signedIn = shell.user !== null;
  const year = new Date().getFullYear();

  const legal = [
    { href: legalUrl(locale, "privacy"), label: t("legal.privacyPolicy") },
    { href: legalUrl(locale, "terms"), label: t("legal.termsOfService") },
    { href: legalUrl(locale, "cookiePolicy"), label: t("legal.cookiePolicy") },
    { href: legalUrl(locale, "legalNotice"), label: t("legal.legalNotice") },
  ];

  return (
    <div className="flex min-h-screen w-full flex-col bg-background">
      {/* pt-safe, not pt-safe-page: the bar sits under the notch on a phone and
          flush with the top of a browser window, instead of carrying a 2.5rem
          gap that only made sense when the page had no header of its own. */}
      {/* Phone header. pt-safe, not pt-safe-page: the bar sits under the notch
          instead of carrying a 2.5rem gap that only made sense when the page
          had no header of its own. */}
      {phoneChrome && (
        <header className="pt-safe sticky top-0 z-20 border-b border-muted/15 bg-background/90 backdrop-blur md:hidden">
          <div className="flex h-16 w-full items-center gap-3 px-5">
            {back && <BackButton />}
            <Link href={signedIn ? "/feed" : "/"} aria-label={t("eventPage.homeAria")} className="shrink-0">
              <Wordmark width={280} className="w-32" />
            </Link>
            <div className="ml-auto flex items-center gap-3">
              {signedIn ? (
                <Link
                  href="/feed"
                  className="rounded-full bg-primary px-4 py-2 font-heading text-sm text-foreground transition-colors hover:bg-primary-dark"
                >
                  {t("publicShell.openApp")}
                </Link>
              ) : (
                <Link href="/signin" className="font-heading text-sm text-accent">
                  {t("common.signIn")}
                </Link>
              )}
            </div>
          </div>
        </header>
      )}
      {/* Desktop header: the app's own bar. */}
      <TopNav
        role={shell.profile?.role ?? "fan"}
        artistStatus={shell.profile?.artist_status ?? null}
        userId={shell.user?.id ?? ""}
        unreadCount={shell.unreadCount}
        isGuest={!signedIn}
        isPro={Boolean(shell.proAccount?.active)}
        back={back && signedIn}
      />

      <main className="flex flex-1 flex-col">{children}</main>

      <footer className={`mt-16 border-t border-muted/15 ${phoneChrome ? "" : "max-md:hidden"}`}>
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-10 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr] lg:px-8">
          <div className="flex flex-col gap-3">
            <Wordmark width={280} className="w-32" />
            <p className="font-heading text-xs uppercase tracking-[0.2em] text-muted">
              {t("landing.tagline")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-muted/40 px-3 py-1.5 font-heading text-xs text-foreground transition-colors hover:border-foreground"
              >
                {t("publicShell.appStore")}
              </a>
              <a
                href={PLAY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-muted/40 px-3 py-1.5 font-heading text-xs text-foreground transition-colors hover:border-foreground"
              >
                {t("publicShell.googlePlay")}
              </a>
            </div>
            <LanguageToggle className="mt-2 self-start md:hidden" />
          </div>
          <FooterColumn
            title={t("publicShell.discover")}
            links={[
              { href: "/explore", label: t("publicShell.explore") },
              { href: "/conciertos-hoy", label: t("publicShell.tonight") },
              { href: "/feed", label: t("publicShell.feed") },
            ]}
          />
          <FooterColumn
            title={t("publicShell.organisers")}
            links={[
              { href: "/for-artists", label: t("publicShell.forArtists") },
              { href: legalUrl(locale, "organiserTerms"), label: t("legal.organiserTerms"), external: true },
            ]}
          />
          <FooterColumn title={t("publicShell.legal")} links={legal.map((l) => ({ ...l, external: true }))} />
        </div>
        <p className="mx-auto w-full max-w-6xl px-5 pb-8 text-xs text-muted lg:px-8">
          {t("publicShell.copyright", { year })}
        </p>
      </footer>
    </div>
  );
}

function FooterColumn({
  title,
  links,
}: {
  title: string;
  links: { href: string; label: string; external?: boolean }[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-heading text-xs uppercase tracking-wide text-muted">{title}</p>
      {links.map((link) =>
        link.external ? (
          <a
            key={link.href}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-foreground/85 transition-colors hover:text-foreground"
          >
            {link.label}
          </a>
        ) : (
          <Link
            key={link.href}
            href={link.href}
            className="text-sm text-foreground/85 transition-colors hover:text-foreground"
          >
            {link.label}
          </Link>
        )
      )}
    </div>
  );
}
