"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import BackButton from "@/components/ui/BackButton";
import EditProfileForm from "@/components/settings/EditProfileForm";
import { createClient } from "@/lib/supabase/client";
import { fetchCurrentUser } from "@/lib/supabase/queries";
import { AppUser } from "@/lib/types";
import { canActAsArtist, isArtistRole } from "@/lib/roles";
import { useT } from "@/lib/i18n/LocaleProvider";

export default function EditProfilePage() {
  const { t } = useT();
  const router = useRouter();
  const [user, setUser] = useState<AppUser | null>(null);

  useEffect(() => {
    const supabase = createClient();
    fetchCurrentUser(supabase).then((current) => {
      // Fans get in too, for the photo. Bio and social links are artist
      // furniture - they only appear on an artist page - so the form shows
      // just the picture for everyone else rather than asking a fan to fill
      // in a Spotify link that nothing will ever render.
      if (!current) {
        router.replace("/");
        return;
      }
      if (isArtistRole(current.role) && !canActAsArtist(current)) {
        router.replace("/profile");
        return;
      }
      setUser(current);
    });
  }, [router]);

  if (!user) return null;

  return (
    <div className="p-4 md:mx-auto md:max-w-2xl">
      <div className="mb-6 flex items-center gap-3">
        <BackButton />
        <h1 className="font-display text-2xl text-foreground">{t("editProfile.title")}</h1>
      </div>

      <EditProfileForm
        user={user}
        onSaved={() => {
          router.push("/profile");
          router.refresh();
        }}
      />
    </div>
  );
}
