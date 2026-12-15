"use client";

import Link from "next/link";
import SwitchToArtistRow from "@/app/(app)/profile/SwitchToArtistRow";
import { LOCALES, LOCALE_LABELS } from "@/lib/i18n/config";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { ProAccountType } from "@/lib/pro";

// The rows of Settings, shared by the phone's sheet (SettingsSheet) and the
// desktop page (SettingsClient, #259) so a new setting can't turn up in only one
// of them. They are bg-background: both homes lay them on a bg-surface panel.

const ROW = "flex items-center justify-between gap-4 rounded-2xl bg-background px-4 py-3.5 text-left";

export function LinkRow({ href, label, hint }: { href: string; label: string; hint: string }) {
  return (
    <Link href={href} className={`${ROW} transition-colors md:hover:bg-surface-raised`}>
      <span className="text-sm text-foreground">{label}</span>
      <span className="text-right text-xs text-muted">{hint}</span>
    </Link>
  );
}

export function ButtonRow({
  onClick,
  label,
  hint,
}: {
  onClick: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <button type="button" onClick={onClick} className={`${ROW} transition-colors md:hover:bg-surface-raised`}>
      <span className="text-sm text-foreground">{label}</span>
      {hint && <span className="text-right text-xs text-muted">{hint}</span>}
    </button>
  );
}

/** Detected from the browser on the first visit; this is the manual override,
 *  remembered after. */
export function LanguageRow() {
  const { t, locale, setLocale } = useT();
  return (
    <div className="flex items-center justify-between rounded-2xl bg-background px-4 py-3">
      <span className="text-sm text-foreground">{t("language.label")}</span>
      <div className="flex gap-1 rounded-full bg-surface p-1">
        {LOCALES.map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => setLocale(code)}
            className={`rounded-full px-3 py-1 text-xs font-heading ${
              locale === code ? "bg-primary text-foreground" : "text-muted"
            }`}
          >
            {LOCALE_LABELS[code]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Doors to the other places an account can work from. Empty for most people. */
export function WorkspaceRows({
  isAdmin,
  canSwitchAccounts,
  proType,
}: {
  isAdmin: boolean;
  canSwitchAccounts: boolean;
  proType: ProAccountType | null;
}) {
  // English on purpose, all three: back-office doors, not fan screens.
  return (
    <>
      {/* The phone's only way into the web admin panel (#157). */}
      {isAdmin && <LinkRow href="/admin" label="Admin panel" hint="Manage gigs, scan at the door" />}
      {/* Multi-account switcher (#192), admin-only. Stays visible while "acting
          as" another account (canSwitchAccounts) so there's always a way back. */}
      {canSwitchAccounts && (
        <LinkRow href="/account" label="Switch account" hint="Jump between your accounts" />
      )}
      {/* Same door for a promoter or venue (#88). */}
      {proType && (
        <LinkRow
          href="/pro"
          label="Pro panel"
          hint={proType === "venue" ? "Your venue's shows and sales" : "Your shows and sales"}
        />
      )}
    </>
  );
}

/** What an artist account is promised, or a fan is offered. */
export function ArtistRows({
  isArtist,
  proType,
}: {
  isArtist: boolean;
  proType: ProAccountType | null;
}) {
  const { t } = useT();
  if (isArtist) {
    return (
      <>
        {["profile.promotions", "profile.analytics"].map((row) => (
          <div key={row} className={ROW}>
            <span className="text-sm text-foreground">{t(row)}</span>
            <span className="text-xs uppercase text-muted">{t("settings.comingSoon")}</span>
          </div>
        ))}
      </>
    );
  }
  // Fans can opt into becoming an artist here; it drops them on the same claim
  // form and admin review a new artist goes through. Not offered to a promoter
  // or venue: they already have the organiser tools, and the artist claim asks
  // them to prove they are the act, which they aren't.
  return proType ? null : <SwitchToArtistRow />;
}
