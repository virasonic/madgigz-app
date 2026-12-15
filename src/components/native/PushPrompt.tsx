"use client";

import { useT } from "@/lib/i18n/LocaleProvider";
import { usePush } from "./usePush";

// The invitation at the top of the Notifications screen (#253). Shown only in an
// app that can do it and only to someone who has never been asked: iOS asks its
// own question once, ever, so we ask ours first and let "not now" cost nothing.
// Once answered it is gone, and the switch in Settings takes over.
export default function PushPrompt({ userId }: { userId: string }) {
  const { t } = useT();
  const { status, busy, failed, turnOn } = usePush(userId);

  if (status !== "prompt" && !failed) return null;

  return (
    <div className="mb-4 rounded-2xl bg-surface p-4">
      <p className="font-heading text-sm text-foreground">{t("push.promptTitle")}</p>
      <p className="mt-1 text-xs text-muted">{t("push.promptBody")}</p>
      <button
        type="button"
        onClick={turnOn}
        disabled={busy}
        className="mt-3 rounded-full bg-primary px-4 py-2 font-heading text-sm text-foreground transition-colors hover:bg-primary-dark disabled:opacity-60"
      >
        {t("push.promptButton")}
      </button>
      {failed && <p className="mt-2 text-xs text-danger">{t("push.failed")}</p>}
    </div>
  );
}
