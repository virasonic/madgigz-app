"use client";

import { useT } from "@/lib/i18n/LocaleProvider";
import { openPhoneSettings } from "@/lib/push-client";
import { usePush } from "./usePush";

// "Notifications" in Settings (#253): a switch for this phone. Absent wherever
// there is nothing to switch - a browser, Android for now, an older app build.
export default function PushSettingsRow({ userId }: { userId: string }) {
  const { t } = useT();
  const { status, busy, failed, turnOn, turnOff } = usePush(userId);

  if (status === null || status === "unsupported") return null;

  // iOS won't ask twice, so a switch here could only lie.
  if (status === "denied") {
    return (
      <button
        type="button"
        onClick={openPhoneSettings}
        className="flex items-center justify-between gap-4 rounded-2xl bg-background px-4 py-3.5 text-left"
      >
        <span className="text-sm text-foreground">{t("push.settingsLabel")}</span>
        <span className="text-right text-xs text-muted">{t("push.blocked")}</span>
      </button>
    );
  }

  const on = status === "on";
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl bg-background px-4 py-3">
      <span>
        <span className="block text-sm text-foreground">{t("push.settingsLabel")}</span>
        {failed && <span className="mt-0.5 block text-xs text-danger">{t("push.failed")}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={t("push.settingsLabel")}
        onClick={on ? turnOff : turnOn}
        disabled={busy}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${
          on ? "bg-primary-bright" : "bg-muted/30"
        }`}
      >
        <span
          className={`absolute left-0 top-1 h-5 w-5 rounded-full bg-foreground transition-transform ${
            on ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}
