"use server";

import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Registering this phone for pushes (#253). Through the server, not the browser
// client: push_devices is service-role-only (addendum_076), and the user id has
// to come from the session rather than from whoever is calling.

const APP_IDS = new Set(["es.aurasonic.madgigz", "es.aurasonic.madgigz.staging"]);
// APNs tokens are hex. Apple says not to assume a length.
const IOS_TOKEN = /^[0-9A-Fa-f]{32,512}$/;
// Enough for anyone's phones and old phones; stops one account filling the table.
const MAX_DEVICES = 10;

export async function registerPushDevice(input: {
  token: string;
  appId: string;
  locale: string;
}): Promise<{ ok: boolean }> {
  const { token, appId, locale } = input;
  if (typeof token !== "string" || !IOS_TOKEN.test(token) || !APP_IDS.has(appId)) {
    return { ok: false };
  }
  try {
    // An admin "viewing as" someone must not have that person's notifications
    // start arriving on their own phone.
    if ((await cookies()).get("mg_impersonating")) return { ok: false };

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false };

    const admin = createAdminClient();
    // Keyed on the token, so a phone that changes hands moves to whoever is
    // signed in now. `environment` is left alone: the sender works that out.
    const { error } = await admin.from("push_devices").upsert(
      {
        token: token.toUpperCase(),
        user_id: user.id,
        platform: "ios",
        app_id: appId,
        locale: locale === "en" ? "en" : "es",
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "token" }
    );
    if (error) {
      // 42P01 / PGRST205 = addendum_076 hasn't been run here yet.
      if (error.code !== "42P01" && error.code !== "PGRST205") {
        console.error("registerPushDevice failed:", error);
      }
      return { ok: false };
    }

    const { data: mine } = await admin
      .from("push_devices")
      .select("token")
      .eq("user_id", user.id)
      .order("last_seen_at", { ascending: false });
    const extra = (mine ?? []).slice(MAX_DEVICES).map((d) => d.token as string);
    if (extra.length > 0) await admin.from("push_devices").delete().in("token", extra);

    return { ok: true };
  } catch (err) {
    console.error("registerPushDevice threw:", err);
    return { ok: false };
  }
}

// No session check on purpose: this runs as somebody signs out, possibly after
// their session has already lapsed. Holding the token is the proof - only the
// phone itself and our server ever have it - and the worst it can do is stop
// pushes to that one phone.
export async function unregisterPushDevice(token: string): Promise<{ ok: boolean }> {
  if (typeof token !== "string" || !IOS_TOKEN.test(token)) return { ok: false };
  try {
    const { error } = await createAdminClient()
      .from("push_devices")
      .delete()
      .eq("token", token.toUpperCase());
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}
