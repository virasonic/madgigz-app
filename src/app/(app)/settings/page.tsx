import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getOwner } from "@/lib/account-switch";
import { hasFiscalIdentity } from "@/lib/fiscal-server";
import { fetchProAccount } from "@/lib/pro";
import { isArtistRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { fetchCurrentUser, fetchFanPreferences, fetchGenres } from "@/lib/supabase/queries";
import SettingsClient from "./SettingsClient";

// Settings as a page (#259), for screens wide enough to have the top bar. A
// phone opens the sheet on the profile instead (SettingsSheet).
export default async function SettingsPage() {
  const supabase = await createClient();
  const user = await fetchCurrentUser(supabase);
  if (!user) redirect("/signin?next=/settings");

  const [genres, preferences, fiscalProvided, proAccount, cookieStore] = await Promise.all([
    fetchGenres(supabase),
    fetchFanPreferences(supabase, user.id),
    isArtistRole(user.role) ? hasFiscalIdentity(user.id) : Promise.resolve(false),
    fetchProAccount(supabase, user.id),
    cookies(),
  ]);

  return (
    <SettingsClient
      user={user}
      genres={genres}
      preferences={preferences}
      fiscalProvided={fiscalProvided}
      proType={proAccount?.active ? proAccount.type : null}
      // Same rule as the profile page: an admin, or an admin acting as someone.
      canSwitchAccounts={user.role === "admin" || getOwner(cookieStore) !== null}
    />
  );
}
