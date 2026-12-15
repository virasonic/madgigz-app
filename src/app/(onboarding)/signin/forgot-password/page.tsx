"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import BackButton from "@/components/ui/BackButton";
import ResendButton from "@/components/auth/ResendButton";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { createClient } from "@/lib/supabase/client";
import { useT } from "@/lib/i18n/LocaleProvider";

export default function ForgotPasswordPage() {
  const { t } = useT();
  const router = useRouter();
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | undefined>();
  const [verifying, setVerifying] = useState(false);

  async function sendResetLink() {
    const { error: sendError } = await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/confirm`,
    });
    return sendError;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError(t("signup.errorEmail"));
      return;
    }
    setError(undefined);
    setSubmitting(true);
    const sendError = await sendResetLink();
    setSubmitting(false);
    // "You can only request this after N seconds": the email from a moment ago
    // is still good, so carry on to the inbox screen. Anything else means none
    // was sent, and claiming one was leaves people waiting for nothing.
    if (sendError && !/after \d+ seconds/i.test(sendError.message)) {
      console.error("reset email refused:", sendError.message);
      setError(t("verifyEmail.resendFailed"));
      return;
    }
    setSent(true);
  }

  // The code path, same as signup's verify-email screen: the emailed link opens
  // wherever the phone decides (often Safari), and then the session lands there
  // instead of in the app. Typing the code keeps the whole reset on this screen.
  async function handleVerify(event: FormEvent) {
    event.preventDefault();
    const token = code.trim();
    if (token.length < 6) {
      setCodeError(t("verifyEmail.codeError"));
      return;
    }
    setVerifying(true);
    setCodeError(undefined);
    const { data, error: otpError } = await createClient().auth.verifyOtp({
      email,
      token,
      type: "recovery",
    });
    if (otpError || !data.user) {
      setVerifying(false);
      setCodeError(t("verifyEmail.codeError"));
      return;
    }
    router.push("/signin/reset-password");
  }

  if (sent) {
    return (
      <div className="flex flex-1 flex-col">
        <BackButton href="/signin" />
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <h1 className="font-display text-3xl text-foreground">{t("common.checkInbox")}</h1>
          <p className="mt-2 text-sm text-muted">
            {t("forgotPassword.sentTo")} <span className="text-foreground">{email}</span>.{" "}
            {t("forgotPassword.linkOrCode")}
          </p>

          <form onSubmit={handleVerify} className="mt-8 w-full max-w-xs text-left">
            <Input
              label={t("verifyEmail.enterCodeLabel")}
              value={code}
              // Length-agnostic, as on verify-email: the OTP length is a Supabase
              // dashboard setting (6-10).
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 10))}
              inputMode="numeric"
              autoComplete="one-time-code"
              error={codeError}
            />
            <Button type="submit" className="mt-3 w-full" disabled={verifying}>
              {verifying ? t("verifyEmail.verifying") : t("verifyEmail.verify")}
            </Button>
          </form>

          <div className="mt-4 w-full max-w-xs">
            <ResendButton label={t("forgotPassword.resend")} onSend={sendResetLink} />
          </div>

          <p className="mt-6 text-sm text-muted">
            <Link href="/signin" className="font-heading text-foreground">
              {t("forgotPassword.backToSignIn")}
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <BackButton fallbackHref="/signin" />
      <h1 className="font-display mt-8 text-3xl text-foreground">{t("forgotPassword.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("forgotPassword.subtitle")}</p>

      <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
        <Input
          label={t("signup.emailLabel")}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
          autoComplete="email"
        />
        <Button type="submit" className="mt-2" disabled={submitting}>
          {submitting ? t("forgotPassword.submitting") : t("forgotPassword.submit")}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        <Link href="/signin" className="font-heading text-foreground">
          {t("forgotPassword.backToSignIn")}
        </Link>
      </p>
    </div>
  );
}
