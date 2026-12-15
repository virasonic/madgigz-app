"use client";

import { useRouter } from "next/navigation";
import { clearSwitchOnSignOut } from "@/app/(app)/account/actions";
import { clearOfflineTickets } from "@/lib/offline-tickets";
import { clearNativeOfflineTickets } from "@/lib/offline-tickets-native";
import { forgetPushDevice } from "@/lib/push-client";
import { createClient } from "@/lib/supabase/client";

/** Log out, and leave nothing of this account behind on the device. */
export function useLogOut() {
  const router = useRouter();

  return async function logOut() {
    // Before anything else: this phone stops being theirs to notify (#253).
    await forgetPushDevice();
    const supabase = createClient();
    await supabase.auth.signOut();
    // Don't leave this account's offline tickets on the device for the next
    // person to sign in (#129) — both the web cache and the native mirror.
    clearOfflineTickets();
    void clearNativeOfflineTickets();
    // Wipe any remembered account-switcher sessions (#192) so one person's saved
    // logins never carry over to the next on a shared device.
    await clearSwitchOnSignOut();
    router.replace("/");
    router.refresh();
  };
}
