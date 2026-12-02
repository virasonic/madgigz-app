import type { SupabaseClient, User } from "@supabase/supabase-js";
import { fetchUnreadCount } from "@/lib/notifications";
import { fetchProAccount } from "@/lib/pro";
import type { ArtistStatus, Role } from "@/lib/types";

export interface ShellProfile {
  role: Role;
  onboarding_complete: boolean;
  artist_status: ArtistStatus | null;
}

export interface ShellUser {
  user: User | null;
  profile: ShellProfile | null;
  unreadCount: number;
  proAccount: Awaited<ReturnType<typeof fetchProAccount>>;
}

/**
 * Everything the top bar needs to draw itself for whoever is looking: the
 * session, the role (which rows to show), the unread count (the bell) and
 * whether they have a pro panel. One helper because two layouts draw the same
 * bar - the (app) shell and PublicShell (#242) - and the bar must not know
 * different things about the same person depending on which page they are on.
 *
 * A guest costs nothing beyond the session check. The pro lookup is one extra
 * primary-key read for a signed-in user; it returns null (never throws) on a
 * database where addendum_051 hasn't been run yet.
 */
export async function fetchShellUser(supabase: SupabaseClient): Promise<ShellUser> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { user: null, profile: null, unreadCount: 0, proAccount: null };

  const [profile, unreadCount, proAccount] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, onboarding_complete, artist_status")
      .eq("id", user.id)
      .single()
      .then((r) => (r.data as ShellProfile | null) ?? null),
    fetchUnreadCount(supabase, user.id),
    fetchProAccount(supabase, user.id),
  ]);

  return { user, profile, unreadCount, proAccount };
}
