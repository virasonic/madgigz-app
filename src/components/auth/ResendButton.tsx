"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n/LocaleProvider";

/** Supabase's default minimum gap between two auth emails to one address. */
const COOLDOWN_SECONDS = 60;

interface ResendButtonProps {
  label: string;
  /** Sends the email again; resolves with Supabase's error, if any. */
  onSend: () => Promise<{ message: string } | null>;
}

// "Resend" for the check-your-inbox screens. Supabase refuses a second email to
// the same address within a minute, and any email once the project's hourly cap
// is spent - and the button used to say "Link resent" either way, with nothing
// on its way (Vir, 15 Dec 2026). So it counts the minute down before it can be
// pressed, starting at once because an email has just gone out when one of
// those screens opens, and says so when a send is refused.
export default function ResendButton({ label, onSend }: ResendButtonProps) {
  const { t } = useT();
  const [secondsLeft, setSecondsLeft] = useState(COOLDOWN_SECONDS);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<"sent" | "failed" | null>(null);

  const waiting = secondsLeft > 0;
  useEffect(() => {
    if (!waiting) return;
    // Counted against the clock, not by ticks: the phone freezes timers while
    // the person is away in their mail app, which is exactly where they go.
    const until = Date.now() + COOLDOWN_SECONDS * 1000;
    const timer = setInterval(
      () => setSecondsLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))),
      1000
    );
    return () => clearInterval(timer);
  }, [waiting]);

  async function handleClick() {
    setSending(true);
    setResult(null);
    const error = await onSend();
    setSending(false);
    if (error) console.error("resend refused:", error.message);
    setResult(error ? "failed" : "sent");
    setSecondsLeft(COOLDOWN_SECONDS);
  }

  return (
    <>
      <Button type="button" variant="ghost" onClick={handleClick} disabled={sending || waiting}>
        {waiting ? t("verifyEmail.resendIn", { seconds: secondsLeft }) : label}
      </Button>
      <p aria-live="polite" className="mt-2 text-center text-xs text-muted">
        {result === "sent" && t("verifyEmail.resent")}
        {result === "failed" && <span className="text-danger">{t("verifyEmail.resendFailed")}</span>}
      </p>
    </>
  );
}
