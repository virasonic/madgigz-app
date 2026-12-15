"use client";

import FiscalIdentityCard from "@/components/artist/FiscalIdentityCard";
import PayoutCard from "@/components/artist/PayoutCard";
import { LegalLinksRow } from "@/components/legal/LegalNotice";
import PushSettingsRow from "@/components/native/PushSettingsRow";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { ProAccountType } from "@/lib/pro";
import { ArtistRows, ButtonRow, LanguageRow, LinkRow, WorkspaceRows } from "./SettingsRows";

// Settings on a phone. From md it is a page of its own instead (/settings,
// SettingsClient) and this never shows.
export default function SettingsSheet({
  userId,
  onClose,
  onSendFeedback,
  onLogOut,
  onDeleteAccount,
  payoutConnected,
  payoutReady,
  fiscalProvided,
  isArtist,
  isAdmin,
  canSwitchAccounts,
  proType,
}: {
  userId: string;
  onClose: () => void;
  onSendFeedback: () => void;
  onLogOut: () => void;
  onDeleteAccount: () => void;
  payoutConnected: boolean;
  payoutReady: boolean;
  fiscalProvided: boolean;
  isArtist: boolean;
  isAdmin: boolean;
  canSwitchAccounts: boolean;
  proType: ProAccountType | null;
}) {
  const { t } = useT();
  const { handleProps, sheetStyle } = useDragToDismiss(onClose);
  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 md:hidden"
      onClick={onClose}
    >
      <div
        className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-6 pb-10"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...handleProps} className="mx-auto -mt-3 mb-2 flex w-full justify-center pb-3 pt-3">
          <div className="h-1 w-10 rounded-full bg-muted/30" />
        </div>
        {/* Explicit close control: the sheet also dismisses on drag / tap-out,
            but in the native app there's no browser back button, so without a
            visible X the settings screen felt like a dead end (esp. iOS). */}
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-xl text-foreground">{t("settings.title")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-background text-muted transition-colors hover:bg-primary hover:text-foreground"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <LinkRow
            href="/profile/edit"
            label={t("settings.editProfile")}
            hint={isArtist ? t("settings.editProfileBioPhoto") : t("settings.editProfilePhoto")}
          />

          {/* Credentials (email + password) live on their own page, since they
              go through Supabase Auth rather than the profiles row that Edit
              Profile writes. Shown to everyone - a fan needs them as much as an
              artist does. */}
          <LinkRow href="/profile/account" label={t("settings.account")} hint={t("settings.accountHint")} />

          {/* #170: discovery preferences. Shown to everyone here - artists browse
              and explore shows too, they just reach it from Settings rather than
              the feed's top-right slot (which is their content "+"). */}
          <LinkRow href="/preferences" label={t("preferences.title")} hint={t("preferences.settingsHint")} />

          {/* Pushes to this phone (#253). Draws nothing outside the app. */}
          <PushSettingsRow userId={userId} />

          <WorkspaceRows isAdmin={isAdmin} canSwitchAccounts={canSwitchAccounts} proType={proType} />

          <LanguageRow />

          {isArtist && <PayoutCard connected={payoutConnected} ready={payoutReady} />}
          {isArtist && <FiscalIdentityCard provided={fiscalProvided} />}
          <ArtistRows isArtist={isArtist} proType={proType} />

          {/* Below the real settings, above nothing - it is a thing you reach
              for when something has gone wrong, so it should be findable
              without competing with what people came here to do. */}
          <ButtonRow
            onClick={onSendFeedback}
            label={t("settings.sendFeedback")}
            hint={t("settings.sendFeedbackHint")}
          />

          {/* Account controls live here now (#113) rather than loose on the
              profile body. Log Out as a normal row. */}
          <ButtonRow onClick={onLogOut} label={t("profile.logOut")} />
        </div>

        {/* The permanent home of the legal documents - consumer law expects
            them findable any time, not only flashed at signup/checkout. */}
        <LegalLinksRow className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted" />

        {/* Quiet and last: rare and irreversible, kept apart from the rows above
            so it doesn't sit like just another setting. */}
        <button
          type="button"
          onClick={onDeleteAccount}
          className="mt-4 w-full text-center text-xs text-muted underline underline-offset-4"
        >
          {t("profile.deleteAccount")}
        </button>
      </div>
    </div>
  );
}
