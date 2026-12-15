"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import { type PushStatus, pushStatus, turnOffPush, turnOnPush } from "@/lib/push-client";

/** Push state for a control: null until the phone has answered. */
export function usePush(userId: string) {
  const { locale } = useT();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const check = () => void pushStatus().then((s) => live && setStatus(s));
    check();
    // Coming back from iPhone Settings, where the answer may have changed.
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setFailed(false);
    const result = await turnOnPush(userId, locale);
    setStatus(result.status);
    setFailed(result.failed);
    setBusy(false);
  }

  async function turnOff() {
    setBusy(true);
    setFailed(false);
    await turnOffPush();
    setStatus("off");
    setBusy(false);
  }

  return { status, busy, failed, turnOn, turnOff };
}
