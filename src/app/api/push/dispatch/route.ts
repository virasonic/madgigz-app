import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { apnsConfig } from "@/lib/apns";
import { dispatchPushes } from "@/lib/push-dispatch";
import { createAdminClient } from "@/lib/supabase/admin";

// The database's way of saying "there are pushes to send" (#253). Called by
// request_push_dispatch() in addendum_076: straight after a notification is
// written, and once a minute while anything is waiting.
//
// The request says nothing but "look at the queue" - which rows, which phones
// and what they say is all read here - so a caller who got past the secret
// could still only cause due pushes to go out a few seconds early.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Stop claiming new work with time left to finish what is in hand.
const BUDGET_MS = 40_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: NextRequest) {
  const admin = createAdminClient();

  // The secret lives in the database, which both ends already trust, rather
  // than in a variable somebody has to copy into two places.
  const { data: settings, error } = await admin
    .from("push_settings")
    .select("dispatch_secret")
    .maybeSingle();
  if (error || !settings?.dispatch_secret) {
    return NextResponse.json({ error: "Not configured" }, { status: 503 });
  }
  const given = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(digest(given), digest(`Bearer ${settings.dispatch_secret}`))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Checked before claiming anything: a claim uses up one of a row's three
  // attempts, and a missing key shouldn't.
  const config = apnsConfig();
  if (!config) {
    console.error("push: APNS_KEY_ID / APNS_PRIVATE_KEY are not set; nothing sent");
    return NextResponse.json({ error: "No Apple push key" }, { status: 503 });
  }

  try {
    const result = await dispatchPushes(admin, config, Date.now() + BUDGET_MS);
    if (result.refused.length > 0) console.error("push: Apple refused some:", result.refused);
    return NextResponse.json({ ...result, refused: result.refused.length });
  } catch (err) {
    console.error("push: dispatch failed:", err);
    return NextResponse.json({ error: "Dispatch failed" }, { status: 500 });
  }
}
