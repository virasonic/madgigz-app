"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import BackButton from "@/components/ui/BackButton";
import AccountForms from "@/components/settings/AccountForms";
import { createClient } from "@/lib/supabase/client";
import { fetchCurrentUser } from "@/lib/supabase/queries";
import { useT } from "@/lib/i18n/LocaleProvider";

// The account screen a normal app has: see the email you signed up with, change
// it, and change your password. Username/photo/bio live on Edit Profile.
export default function AccountPage() {
  const { t } = useT();
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    fetchCurrentUser(supabase).then((current) => {
      if (!current) {
        router.replace("/");
        return;
      }
      setEmail(current.email);
    });
  }, [router]);

  if (!email) return null;

  return (
    <div className="p-4 md:mx-auto md:max-w-2xl">
      <div className="mb-6 flex items-center gap-3">
        <BackButton />
        <h1 className="font-display text-2xl text-foreground">{t("account.title")}</h1>
      </div>

      <AccountForms email={email} />
    </div>
  );
}
