import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type ApnsConfig,
  type ApnsEnvironment,
  type ApnsMessage,
  type ApnsOutcome,
  sendApns,
} from "@/lib/apns";
import { getMessages, isLocale, translate } from "@/lib/i18n/config";
import {
  type AppNotification,
  NOTIFICATION_COLUMNS,
  type NotificationRow,
  toNotification,
} from "@/lib/notifications";
import { apnsPayload, pushMessages } from "@/lib/push-message";

// Sends whatever is due in push_queue (addendum_076). Called by the database
// through /api/push/dispatch; server-only, service role.

const BATCH = 200;
// A push that can't be delivered (phone off, no signal) is worth keeping for an
// evening, not for a week.
const EXPIRES_AFTER_S = 12 * 60 * 60;

interface Device {
  token: string;
  user_id: string;
  app_id: string;
  environment: ApnsEnvironment;
  locale: string;
}

interface Send {
  device: Device;
  ids: string[];
  message: ApnsMessage;
}

export interface DispatchResult {
  claimed: number;
  sent: number;
  /** Sends that will be tried again, because Apple or the network had a moment. */
  retrying: number;
  /** Apple's reasons for anything refused, for the logs. Never a token. */
  refused: string[];
}

/** Drains the queue until it is empty or `deadline` (ms since epoch) passes. */
export async function dispatchPushes(
  admin: SupabaseClient,
  config: ApnsConfig,
  deadline: number
): Promise<DispatchResult> {
  const total: DispatchResult = { claimed: 0, sent: 0, retrying: 0, refused: [] };
  while (Date.now() < deadline) {
    const { data, error } = await admin.rpc("claim_push_queue", { p_limit: BATCH });
    if (error) throw new Error(`claim_push_queue: ${error.code} ${error.message}`);
    const ids = (data ?? []) as string[];
    if (ids.length === 0) break;
    total.claimed += ids.length;
    await sendBatch(admin, config, ids, total);
  }
  return total;
}

async function sendBatch(
  admin: SupabaseClient,
  config: ApnsConfig,
  ids: string[],
  total: DispatchResult
): Promise<void> {
  const { data, error } = await admin
    .from("notifications")
    .select(`recipient_id, ${NOTIFICATION_COLUMNS}`)
    .in("id", ids)
    .order("created_at", { ascending: false });
  // Leave the claim standing: it lapses in two minutes and the sweep retries.
  if (error) throw new Error(`reading notifications: ${error.code} ${error.message}`);

  const byUser = new Map<string, AppNotification[]>();
  for (const row of (data ?? []) as unknown as (NotificationRow & { recipient_id: string })[]) {
    byUser.set(row.recipient_id, [...(byUser.get(row.recipient_id) ?? []), toNotification(row)]);
  }
  const users = [...byUser.keys()];

  const [devices, unread] = await Promise.all([
    admin
      .from("push_devices")
      .select("token, user_id, app_id, environment, locale")
      // iOS only for now: Android needs a Firebase project before it has a
      // token to send to (see src/lib/push-client.ts).
      .eq("platform", "ios")
      .in("user_id", users),
    admin.rpc("push_unread_counts", { p_users: users }),
  ]);
  if (devices.error) {
    throw new Error(`reading push_devices: ${devices.error.code} ${devices.error.message}`);
  }
  const badges = new Map(
    ((unread.data ?? []) as { user_id: string; unread: number }[]).map((r) => [
      r.user_id,
      Number(r.unread),
    ])
  );

  const expiresAt = Math.floor(Date.now() / 1000) + EXPIRES_AFTER_S;
  const sends: Send[] = [];
  for (const device of (devices.data ?? []) as Device[]) {
    const messages = getMessages(isLocale(device.locale) ? device.locale : "es");
    const t = (key: string, vars?: Record<string, string | number>) =>
      translate(messages, key, vars);
    const list = byUser.get(device.user_id) ?? [];
    for (const m of pushMessages(list, t)) {
      sends.push({
        device,
        ids: m.ids,
        message: {
          token: device.token,
          topic: device.app_id,
          payload: apnsPayload(m, badges.get(device.user_id) ?? list.length),
          expiresAt,
        },
      });
    }
  }

  const retryUsers = await deliver(admin, config, sends, total);

  // Everything claimed is finished with - sent, refused, read meanwhile, or
  // without a phone any more - except for people Apple couldn't take it for
  // just now. Those keep their claim, which lapses into a retry.
  const keep = new Set(
    [...retryUsers].flatMap((user) => (byUser.get(user) ?? []).map((n) => n.id))
  );
  const finished = ids.filter((id) => !keep.has(id));
  if (finished.length > 0) {
    const { error: clearError } = await admin
      .from("push_queue")
      .delete()
      .in("notification_id", finished);
    if (clearError) console.error("push: clearing the queue failed:", clearError);
  }
}

/** Sends, and returns the people for whom NOTHING got through but might later. */
async function deliver(
  admin: SupabaseClient,
  config: ApnsConfig,
  sends: Send[],
  total: DispatchResult
): Promise<Set<string>> {
  const reached = new Set<string>();
  const waiting = new Set<string>();
  const gone = new Set<string>();
  const moved = new Map<string, ApnsEnvironment>();

  const settle = (send: Send, outcome: ApnsOutcome, reason: string) => {
    if (outcome === "sent") {
      total.sent += 1;
      reached.add(send.device.user_id);
    } else if (outcome === "retry") {
      total.retrying += 1;
      waiting.add(send.device.user_id);
    } else {
      total.refused.push(reason || outcome);
      if (outcome === "gone") gone.add(send.device.token);
    }
  };

  for (const environment of ["production", "sandbox"] as const) {
    const other: ApnsEnvironment = environment === "production" ? "sandbox" : "production";
    const batch = sends.filter((s) => s.device.environment === environment);
    const results = await sendApns(config, environment, batch.map((s) => s.message));

    // A build run from Xcode registers with the sandbox, TestFlight and the App
    // Store with production, and the app can't say which it is. So a token one
    // service doesn't know gets one try at the other, and the answer is kept.
    const strays = batch.filter((_, i) => results[i].outcome === "wrong-environment");
    results.forEach((r, i) => {
      if (r.outcome !== "wrong-environment") settle(batch[i], r.outcome, r.reason);
    });
    const second = await sendApns(config, other, strays.map((s) => s.message));
    second.forEach((r, i) => {
      // Neither service knows it: the token is dead.
      const outcome = r.outcome === "wrong-environment" ? "gone" : r.outcome;
      if (outcome === "sent") moved.set(strays[i].device.token, other);
      settle(strays[i], outcome, r.reason);
    });
  }

  if (gone.size > 0) {
    const { error } = await admin.from("push_devices").delete().in("token", [...gone]);
    if (error) console.error("push: dropping dead devices failed:", error);
  }
  for (const [token, environment] of moved) {
    const { error } = await admin.from("push_devices").update({ environment }).eq("token", token);
    if (error) console.error("push: remembering the environment failed:", error);
  }

  // Someone with two phones who got it on one has been told. Retrying for the
  // other would buzz the first again.
  return new Set([...waiting].filter((user) => !reached.has(user)));
}
