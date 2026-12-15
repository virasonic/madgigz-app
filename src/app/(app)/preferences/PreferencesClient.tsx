"use client";

import BackButton from "@/components/ui/BackButton";
import PreferencesForm from "@/components/preferences/PreferencesForm";
import { useT } from "@/lib/i18n/LocaleProvider";
import { Genre } from "@/lib/types";
import type { FanPreferences } from "@/lib/fan-preferences";

export default function PreferencesClient({
  genres,
  initialPreferences,
}: {
  genres: Genre[];
  initialPreferences: FanPreferences;
}) {
  const { t } = useT();
  return (
    <div className="mx-auto w-full max-w-md px-5 pb-24 md:max-w-2xl">
      <header className="flex items-center gap-3 pb-2 pt-4">
        <BackButton fallbackHref="/feed" />
        <h1 className="font-display text-2xl text-foreground">{t("preferences.title")}</h1>
      </header>
      <p className="mb-6 text-sm text-muted">{t("preferences.subtitle")}</p>
      <PreferencesForm genres={genres} initialPreferences={initialPreferences} />
    </div>
  );
}
