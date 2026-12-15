"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import DeleteAccountDialog from "@/components/account/DeleteAccountDialog";
import FeedbackDialog from "@/components/account/FeedbackDialog";
import FiscalIdentityCard from "@/components/artist/FiscalIdentityCard";
import PayoutCard from "@/components/artist/PayoutCard";
import { LegalLinksRow } from "@/components/legal/LegalNotice";
import PushSettingsRow from "@/components/native/PushSettingsRow";
import PreferencesForm from "@/components/preferences/PreferencesForm";
import AccountForms from "@/components/settings/AccountForms";
import EditProfileForm from "@/components/settings/EditProfileForm";
import {
  ArtistRows,
  ButtonRow,
  LanguageRow,
  WorkspaceRows,
} from "@/components/settings/SettingsRows";
import { useLogOut } from "@/components/settings/useLogOut";
import BackButton from "@/components/ui/BackButton";
import FormSteps from "@/components/ui/FormSteps";
import type { FanPreferences } from "@/lib/fan-preferences";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { ProAccountType } from "@/lib/pro";
import { canActAsArtist, isArtistRole } from "@/lib/roles";
import { AppUser, Genre } from "@/lib/types";

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="font-display text-xl text-foreground">{title}</h2>
      <p className="mb-5 mt-1 text-sm text-muted">{hint}</p>
      {children}
    </section>
  );
}

// The surface the shared rows and cards sit on, as they do in the phone's sheet.
function Panel({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2 rounded-3xl bg-surface p-3">{children}</div>;
}

// The desktop Settings page (#259), in the shape of Add Show: sections on one
// scroll with the list of them down the left. The forms are here on the page,
// not behind links, because each of those links leads to a phone-width screen.
export default function SettingsClient({
  user,
  genres,
  preferences,
  fiscalProvided,
  proType,
  canSwitchAccounts,
}: {
  user: AppUser;
  genres: Genre[];
  preferences: FanPreferences;
  fiscalProvided: boolean;
  proType: ProAccountType | null;
  canSwitchAccounts: boolean;
}) {
  const { t } = useT();
  const router = useRouter();
  const logOut = useLogOut();
  const cameFromPayouts = useSearchParams().get("payout") !== null;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const isArtist = isArtistRole(user.role);
  // An artist still under review has no page to edit yet; the phone's Edit
  // Profile turns them away too.
  const canEditProfile = !isArtist || canActAsArtist(user);

  // Memoised: FormSteps re-watches the page whenever the list changes identity.
  const sections = useMemo(
    () => [
      ...(canEditProfile ? [{ id: "profile", label: t("settings.secProfile") }] : []),
      { id: "account", label: t("settings.secAccount") },
      ...(isArtist ? [{ id: "payouts", label: t("settings.secPayouts") }] : []),
      { id: "preferences", label: t("settings.secPreferences") },
      { id: "language", label: t("settings.secLanguage") },
      { id: "more", label: t("settings.secMore") },
      { id: "leave", label: t("settings.secLeave") },
    ],
    [canEditProfile, isArtist, t]
  );

  // Back from Stripe, or sent here by "set up payouts": go straight to it.
  useEffect(() => {
    if (cameFromPayouts) document.getElementById("payouts")?.scrollIntoView({ block: "start" });
  }, [cameFromPayouts]);

  return (
    <div className="p-4 md:mx-auto md:max-w-2xl md:pt-8 lg:max-w-5xl lg:px-8">
      <div className="mb-8 flex items-center gap-3">
        <BackButton fallbackHref="/profile" />
        <h1 className="font-display text-2xl text-foreground lg:text-3xl">{t("settings.title")}</h1>
      </div>

      <div className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-12">
        <FormSteps steps={sections} numbered={false} />
        {/* The last section fills a screen so it can scroll to the top like the
            others; otherwise the list on the left could never point at it. */}
        <div className="flex min-w-0 flex-col gap-14 pb-16 lg:pb-0 lg:[&>section:last-child]:min-h-[calc(100dvh-5.5rem)]">
          {canEditProfile && (
            <Section
              id="profile"
              title={t("settings.secProfile")}
              hint={isArtist || proType ? t("settings.secProfileHintOrganiser") : t("settings.secProfileHint")}
            >
              <EditProfileForm user={user} onSaved={() => router.refresh()} />
            </Section>
          )}

          <Section id="account" title={t("settings.secAccount")} hint={t("settings.secAccountHint")}>
            <AccountForms email={user.email} />
          </Section>

          {isArtist && (
            <Section id="payouts" title={t("settings.secPayouts")} hint={t("settings.secPayoutsHint")}>
              <Panel>
                <PayoutCard connected={user.stripeAccountConnected} ready={user.stripePayoutsReady} />
                <FiscalIdentityCard provided={fiscalProvided} />
              </Panel>
            </Section>
          )}

          <Section id="preferences" title={t("settings.secPreferences")} hint={t("preferences.subtitle")}>
            <PreferencesForm
              genres={genres}
              initialPreferences={preferences}
              saveClassName="lg:w-auto lg:min-w-48 lg:self-start"
            />
          </Section>

          <Section id="language" title={t("settings.secLanguage")} hint={t("settings.secLanguageHint")}>
            <Panel>
              <LanguageRow />
              {/* Draws nothing in a browser; an iPad's app gets this page. */}
              <PushSettingsRow userId={user.id} />
            </Panel>
          </Section>

          <Section id="more" title={t("settings.secMore")} hint={t("settings.secMoreHint")}>
            <Panel>
              <WorkspaceRows
                isAdmin={user.role === "admin"}
                canSwitchAccounts={canSwitchAccounts}
                proType={proType}
              />
              <ArtistRows isArtist={isArtist} proType={proType} />
              <ButtonRow
                onClick={() => setFeedbackOpen(true)}
                label={t("settings.sendFeedback")}
                hint={t("settings.sendFeedbackHint")}
              />
            </Panel>
            <LegalLinksRow className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 px-3 text-xs text-muted" />
          </Section>

          <Section id="leave" title={t("settings.secLeave")} hint={t("settings.secLeaveHint")}>
            <Panel>
              <ButtonRow onClick={logOut} label={t("profile.logOut")} />
            </Panel>
            <button
              type="button"
              onClick={() => setDeleteOpen(true)}
              className="mt-4 px-3 text-xs text-muted underline underline-offset-4 hover:text-foreground"
            >
              {t("profile.deleteAccount")}
            </button>
          </Section>
        </div>
      </div>

      {deleteOpen && <DeleteAccountDialog onClose={() => setDeleteOpen(false)} />}
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
    </div>
  );
}
