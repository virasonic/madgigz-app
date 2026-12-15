import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { toCents } from "@/lib/pricing";
import {
  ArtistStatus,
  DiscountRow,
  EventItem,
  EventRow,
  mapDiscount,
  mapEvent,
  TicketRow,
} from "@/lib/types";

// Verifies the current session belongs to an admin. Every admin page/action
// calls this first - throws (caught by Next's error boundary) rather than
// silently returning partial data if the check fails.
export async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") throw new Error("Not authorized");
  return user;
}

// The one looser gate: the analyst (#228) may use the analytics exports and
// nothing else. Only /exports calls this. Everything under /admin keeps calling
// requireAdmin() - do not widen that one; add a caller here instead if a second
// analyst-reachable surface ever appears, so the list of what an analyst can
// touch stays greppable.
export async function requireAdminOrAnalyst() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const role = profile?.role as string | undefined;
  if (role !== "admin" && role !== "analyst") throw new Error("Not authorized");
  return { user, role: role as "admin" | "analyst" };
}

export interface AdminUserRow {
  id: string;
  email: string;
  username: string;
  /** The name given at their latest guest checkout (#240), null otherwise. */
  buyerName: string | null;
  role: string;
  /** "promoter" | "venue" for an active pro account, else null (#88). */
  proType: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  ticketCount: number;
  deletionRequestedAt: string | null;
  deletedAt: string | null;
  artistPhotoUrl: string | null;
}

// auth.admin.listUsers() is paginated and returns only the FIRST page (50 users
// by default). Called bare it silently truncates the admin user list - which is
// exactly what made the Users page show 49 while the dashboard (which counts the
// profiles table directly) showed 77. Walk every page via `nextPage` so we get
// them all. `nextPage` is null on the last page, and stays correct even if the
// server clamps perPage below what we ask for.
export async function listAllAuthUsers(admin: SupabaseClient): Promise<User[]> {
  const all: User[] = [];
  let page = 1;
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    all.push(...data.users);
    if (data.nextPage == null) break;
    page = data.nextPage;
  }
  return all;
}

export async function fetchAllUsers(admin: SupabaseClient): Promise<AdminUserRow[]> {
  const authUsers = await listAllAuthUsers(admin);
  const { data: profileRows } = await admin
    .from("profiles")
    .select(
      "id, username, role, pro_type, created_at, deletion_requested_at, deleted_at, artist_photo_url"
    );
  const { data: ticketRows } = await admin.from("tickets").select("user_id");

  // Guest orders' names (#240), oldest first so the latest one wins. Its own
  // query, so a database without the column only goes without the names.
  const { data: nameRows } = await admin
    .from("tickets")
    .select("user_id, buyer_name")
    .not("buyer_name", "is", null)
    .order("purchased_at", { ascending: true });
  const buyerNameById = new Map(
    (nameRows ?? []).map((r) => [r.user_id as string, r.buyer_name as string])
  );

  const ticketCounts = new Map<string, number>();
  (ticketRows ?? []).forEach((row: { user_id: string }) => {
    ticketCounts.set(row.user_id, (ticketCounts.get(row.user_id) ?? 0) + 1);
  });

  const profileById = new Map((profileRows ?? []).map((p) => [p.id, p]));

  return authUsers.map((u) => {
    const profile = profileById.get(u.id);
    return {
      id: u.id,
      email: u.email ?? "",
      username: profile?.username ?? "-",
      buyerName: buyerNameById.get(u.id) ?? null,
      role: profile?.role ?? "fan",
      // Public mirror of an ACTIVE pro account (addendum_053): null for a plain
      // fan or a deactivated pro. A promoter/venue login is deliberately a
      // role='fan' row, so the table labels by this, not by role (#88).
      proType: (profile?.pro_type as string | null) ?? null,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at ?? null,
      ticketCount: ticketCounts.get(u.id) ?? 0,
      deletionRequestedAt: (profile?.deletion_requested_at as string | null) ?? null,
      deletedAt: (profile?.deleted_at as string | null) ?? null,
      artistPhotoUrl: (profile?.artist_photo_url as string | null) ?? null,
    };
  });
}

export async function fetchDashboardStats(admin: SupabaseClient) {
  const [{ count: userCount }, { count: eventCount }, { count: pendingArtistCount }, { data: tickets }] =
    await Promise.all([
      // Tombstoned (purged) accounts aren't real users any more, so they don't
      // count toward the total.
      admin.from("profiles").select("*", { count: "exact", head: true }).is("deleted_at", null),
      admin.from("events").select("*", { count: "exact", head: true }),
      // The application, not the role (#209) - an applicant is a fan until
      // approved, so filtering on role would show a permanent zero.
      admin
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .eq("artist_status", "pending"),
      admin.from("tickets").select("quantity, price_paid, purchased_at, refunded"),
    ]);

  // Net tickets sold (refunds removed) is the headline; the gross total is kept
  // for the "(N)" in brackets. Revenue already excludes refunds - that money
  // went back to the buyer.
  const ticketsSoldTotal = (tickets ?? []).reduce((sum, t) => sum + t.quantity, 0);
  const ticketsSold = (tickets ?? [])
    .filter((t) => !t.refunded)
    .reduce((sum, t) => sum + t.quantity, 0);
  const revenue = (tickets ?? [])
    .filter((t) => !t.refunded)
    .reduce((sum, t) => sum + Number(t.price_paid), 0);

  // Bucket the day-series by the Madrid calendar day, not UTC: a sale or signup
  // at 00:30 Madrid belongs to "today", but UTC would file it under yesterday
  // and smear the daily trend across the wrong days. en-CA formats as YYYY-MM-DD.
  const madridDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dayOf = (iso: string) => madridDay.format(new Date(iso));

  // Sales per day: gross ticket volume (what fans paid) and the ticket count,
  // bucketed by purchase day. Refunds are excluded, matching the Revenue figure -
  // that money went back. Reuses the tickets already fetched above, no new query.
  const salesByDay = new Map<string, { grossEuros: number; tickets: number }>();
  (tickets ?? [])
    .filter((t) => !t.refunded && t.purchased_at)
    .forEach((t) => {
      const day = dayOf(t.purchased_at as string);
      const row = salesByDay.get(day) ?? { grossEuros: 0, tickets: 0 };
      row.grossEuros += Number(t.price_paid);
      row.tickets += t.quantity;
      salesByDay.set(day, row);
    });

  const { data: profileDates } = await admin.from("profiles").select("created_at");
  const signupsByDay = new Map<string, number>();
  (profileDates ?? []).forEach((p) => {
    signupsByDay.set(dayOf(p.created_at), (signupsByDay.get(dayOf(p.created_at)) ?? 0) + 1);
  });

  return {
    userCount: userCount ?? 0,
    eventCount: eventCount ?? 0,
    pendingArtistCount: pendingArtistCount ?? 0,
    ticketsSold,
    ticketsSoldTotal,
    revenue,
    // Most recent day first, so the newest sit at the top of each panel.
    signupsByDay: Array.from(signupsByDay.entries()).sort(([a], [b]) => b.localeCompare(a)),
    salesByDay: Array.from(salesByDay.entries()).sort(([a], [b]) => b.localeCompare(a)),
  };
}

export interface StorageBucketUsage {
  bucket: string;
  bytes: number;
  files: number;
}

export interface StorageUsage {
  totalBytes: number;
  buckets: StorageBucketUsage[];
}

// Rolls up file storage per bucket via the admin_storage_usage() RPC
// (addendum_034), which is the only way to reach storage.objects - that table
// lives in the `storage` schema, which PostgREST doesn't expose. Returns zeros
// (rather than throwing) if the migration hasn't run yet, so the dashboard
// still renders during the window between deploy and running the SQL.
export async function fetchStorageUsage(admin: SupabaseClient): Promise<StorageUsage> {
  const { data, error } = await admin.rpc("admin_storage_usage");

  if (error) {
    // 42883 = function doesn't exist, i.e. addendum_034 hasn't run.
    if (error.code !== "42883") console.error("fetchStorageUsage failed:", error);
    return { totalBytes: 0, buckets: [] };
  }

  const buckets: StorageBucketUsage[] = (
    (data ?? []) as { bucket_id: string; bytes: number; files: number }[]
  ).map((r) => ({
    bucket: r.bucket_id,
    bytes: Number(r.bytes),
    files: Number(r.files),
  }));

  return {
    totalBytes: buckets.reduce((sum, b) => sum + b.bytes, 0),
    buckets,
  };
}

export interface AdminArtistApplication {
  id: string;
  email: string;
  username: string;
  artistName: string | null;
  instagram: string | null;
  tiktok: string | null;
  twitter: string | null;
  spotify: string | null;
  youtube: string | null;
  /** Short-lived signed URL, minted per page load - the file lives in a private
   *  bucket and has no public URL. */
  evidenceUrl: string | null;
  artistStatus: ArtistStatus;
  stripeAccountId: string | null;
  stripePayoutsReady: boolean;
  createdAt: string;
}

export async function fetchArtistApplications(
  admin: SupabaseClient
): Promise<AdminArtistApplication[]> {
  const { data: authData } = await admin.auth.admin.listUsers();
  const { data: profileRows } = await admin
    .from("profiles")
    .select(
      "id, username, artist_name, instagram, tiktok, twitter, spotify, youtube, artist_status, stripe_account_id, stripe_payouts_ready, created_at"
    )
    // Role OR application (#209). An applicant is a fan with artist_status set,
    // so the old role-only filter would have emptied this queue of the very
    // people it exists to review; the role half still catches approved artists
    // (and any legacy row whose status was never written). Admins are excluded
    // exactly as the old role filter excluded them - they carry
    // artist_status='approved' so the MadGigz account can run its own shows, and
    // they are not applications anybody reviews.
    .or("role.eq.artist,artist_status.not.is.null")
    .neq("role", "admin");

  const emailById = new Map((authData?.users ?? []).map((u) => [u.id, u.email ?? ""]));

  // Evidence paths live in their own table, not on profiles - profiles is
  // readable by everyone, so a column there would have put verification
  // documents on the open internet.
  const { data: evidenceRows } = await admin
    .from("artist_evidence")
    .select("profile_id, storage_path");

  const signedByProfile = new Map<string, string>();
  await Promise.all(
    (evidenceRows ?? []).map(async (row) => {
      const { data: signed } = await admin.storage
        .from("artist-evidence")
        // An hour is plenty to look at it, and the link dies afterwards rather
        // than being forwardable forever.
        .createSignedUrl(row.storage_path as string, 60 * 60);
      if (signed?.signedUrl) signedByProfile.set(row.profile_id as string, signed.signedUrl);
    })
  );

  const applications = (profileRows ?? []).map((p) => ({
    id: p.id,
    email: emailById.get(p.id) ?? "",
    username: p.username,
    artistName: p.artist_name,
    instagram: p.instagram,
    tiktok: p.tiktok,
    twitter: p.twitter,
    spotify: p.spotify,
    youtube: p.youtube,
    evidenceUrl: signedByProfile.get(p.id as string) ?? null,
    artistStatus: (p.artist_status ?? "approved") as ArtistStatus,
    stripeAccountId: p.stripe_account_id,
    stripePayoutsReady: p.stripe_payouts_ready ?? false,
    createdAt: p.created_at,
  }));

  const statusOrder: Record<ArtistStatus, number> = { pending: 0, rejected: 1, approved: 2 };
  return applications.sort((a, b) => statusOrder[a.artistStatus] - statusOrder[b.artistStatus]);
}

export interface AdminVenue {
  id: string;
  name: string;
  address: string | null;
  city: string;
  postalCode: string | null;
  capacity: number | null;
  verified: boolean;
  active: boolean;
  showCount: number;
  upcomingCount: number;
  ticketsSold: number;
}

// Venue list with the numbers that make it worth having a tab: how much is
// actually being advertised there, and how much of it has sold.
export async function fetchVenuesAdmin(admin: SupabaseClient): Promise<AdminVenue[]> {
  const [{ data: venues }, { data: events }] = await Promise.all([
    admin.from("venues").select("*").order("verified").order("name"),
    admin.from("events").select("id, venue_id, event_date, sold, cancelled"),
  ]);

  const today = new Date().toISOString().slice(0, 10);

  return ((venues ?? []) as Record<string, unknown>[]).map((v) => {
    const mine = ((events ?? []) as Record<string, unknown>[]).filter(
      (e) => e.venue_id === v.id && !e.cancelled
    );
    return {
      id: v.id as string,
      name: v.name as string,
      address: (v.address as string) ?? null,
      city: v.city as string,
      postalCode: (v.postal_code as string) ?? null,
      capacity: (v.capacity as number) ?? null,
      verified: v.verified as boolean,
      active: v.active as boolean,
      showCount: mine.length,
      upcomingCount: mine.filter((e) => (e.event_date as string) >= today).length,
      ticketsSold: mine.reduce((sum, e) => sum + ((e.sold as number) ?? 0), 0),
    };
  });
}

export interface EventInterest {
  saves: number;
  clicks: number;
  shares: number;
}

export async function fetchAllEventsAdmin(
  admin: SupabaseClient
): Promise<{ events: EventItem[]; interest: Record<string, EventInterest> }> {
  const { data } = await admin.from("events").select("*").order("event_date");
  const events = ((data as EventRow[]) ?? []).map(mapEvent);

  // Interest signals per event, aggregated in one pass each (two queries total,
  // not N-per-event). Fine at launch volume; if saved_events / event_link_clicks
  // grow large, move this to a grouped DB view. event_link_clicks may be absent
  // pre-addendum_044 (→ empty), and its `kind` column absent pre-045 (select *
  // just omits it → counted as a click, which is what it was).
  const interest: Record<string, EventInterest> = {};
  const bump = (id: string, key: keyof EventInterest) => {
    (interest[id] ??= { saves: 0, clicks: 0, shares: 0 })[key] += 1;
  };

  const { data: saves } = await admin.from("saved_events").select("event_id");
  for (const s of (saves as { event_id: string }[]) ?? []) bump(s.event_id, "saves");

  const { data: clicks } = await admin.from("event_link_clicks").select("*");
  for (const c of (clicks as { event_id: string; kind?: string | null }[]) ?? []) {
    bump(c.event_id, c.kind === "share" ? "shares" : "clicks");
  }

  return { events, interest };
}

export interface AdminTicketRow {
  id: string;
  username: string;
  eventTitle: string;
  quantity: number;
  pricePaid: number;
  /** Total deducted from the artist: commission + IVA. */
  feeCents: number;
  /** The IVA portion - owed to Hacienda, not revenue. */
  feeVatCents: number;
  refunded: boolean;
  purchasedAt: string;
}

export async function fetchAllTicketsAdmin(admin: SupabaseClient): Promise<AdminTicketRow[]> {
  const { data: tickets } = await admin
    .from("tickets")
    .select("*")
    .order("purchased_at", { ascending: false });
  const { data: profiles } = await admin.from("profiles").select("id, username");
  const { data: events } = await admin.from("events").select("id, title");

  const usernameById = new Map((profiles ?? []).map((p) => [p.id, p.username]));
  const titleById = new Map((events ?? []).map((e) => [e.id, e.title]));

  type FeeRow = TicketRow & {
    application_fee_cents: number | null;
    application_fee_vat_cents: number | null;
  };

  return ((tickets as FeeRow[]) ?? []).map((t) => ({
    id: t.id,
    username: usernameById.get(t.user_id) ?? "-",
    eventTitle: titleById.get(t.event_id) ?? "-",
    quantity: t.quantity,
    pricePaid: Number(t.price_paid),
    feeCents: Number(t.application_fee_cents ?? 0),
    feeVatCents: Number(t.application_fee_vat_cents ?? 0),
    refunded: t.refunded,
    purchasedAt: t.purchased_at,
  }));
}

export async function fetchAllDiscounts(admin: SupabaseClient) {
  const { data } = await admin.from("discounts").select("*").order("created_at", { ascending: false });
  return ((data as DiscountRow[]) ?? []).map(mapDiscount);
}

export interface AdminEventOrder {
  ticketId: string;
  username: string;
  /** The name given at guest checkout (#240), null otherwise. */
  buyerName: string | null;
  quantity: number;
  pricePaidCents: number;
  feeCents: number;
  feeVatCents: number;
  discountCode: string | null;
  refunded: boolean;
  checkedInAt: string | null;
  purchasedAt: string;
}

export interface AdminEventDiscountUsage {
  code: string;
  type: "percent" | "fixed";
  value: number;
  timesUsed: number;
  /** Euros given away by this code on this event, non-refunded orders only -
   *  a refund unwinds the whole order, discount included. */
  discountGivenCents: number;
}

export interface AdminEventDaySales {
  day: string;
  tickets: number;
  revenueCents: number;
}

export interface AdminEventDetail {
  event: EventItem;
  stats: {
    ordersCount: number;
    ticketsSold: number;
    grossCents: number;
    feeCents: number;
    feeVatCents: number;
    netToArtistCents: number;
    refundedOrders: number;
    refundedCents: number;
    checkedInCount: number;
    savesCount: number;
    clicksCount: number;
    sharesCount: number;
  };
  orders: AdminEventOrder[];
  discountUsage: AdminEventDiscountUsage[];
  dailySales: AdminEventDaySales[];
}

// Everything one event's admin detail page needs, in one round trip per
// related table rather than N+1 per ticket.
export async function fetchEventDetail(
  admin: SupabaseClient,
  eventId: string
): Promise<AdminEventDetail | null> {
  const { data: eventRow } = await admin.from("events").select("*").eq("id", eventId).single();
  if (!eventRow) return null;
  const event = mapEvent(eventRow as EventRow);

  // Interest signals shown next to sales. Saves come from the existing
  // saved_events table. Ticket clicks + shares share the event_link_clicks table
  // (addendum_044/045), split by `kind`. Clicks = total − shares, which is
  // correct both before addendum_045 (no kind column → the shares query errors →
  // 0 → clicks = total) and after; a missing table (pre-044) → null counts → 0.
  const { count: savesCount } = await admin
    .from("saved_events")
    .select("*", { count: "exact", head: true })
    .eq("event_id", eventId);
  const { count: interactionsTotal } = await admin
    .from("event_link_clicks")
    .select("*", { count: "exact", head: true })
    .eq("event_id", eventId);
  const { count: sharesRaw } = await admin
    .from("event_link_clicks")
    .select("*", { count: "exact", head: true })
    .eq("event_id", eventId)
    .eq("kind", "share");
  const sharesCount = sharesRaw ?? 0;
  const clicksCount = Math.max(0, (interactionsTotal ?? 0) - sharesCount);

  const { data: ticketRows } = await admin
    .from("tickets")
    .select("*")
    .eq("event_id", eventId)
    .order("purchased_at", { ascending: false });

  type FeeRow = TicketRow & {
    application_fee_cents: number | null;
    application_fee_vat_cents: number | null;
  };
  const tickets = (ticketRows as FeeRow[]) ?? [];

  const userIds = [...new Set(tickets.map((t) => t.user_id))];
  const { data: profileRows } =
    userIds.length > 0
      ? await admin.from("profiles").select("id, username").in("id", userIds)
      : { data: [] as { id: string; username: string }[] };
  const usernameById = new Map((profileRows ?? []).map((p) => [p.id, p.username as string]));

  const discountIds = [...new Set(tickets.map((t) => t.discount_id).filter(Boolean))] as string[];
  const { data: discountRows } =
    discountIds.length > 0
      ? await admin.from("discounts").select("*").in("id", discountIds)
      : { data: [] as DiscountRow[] };
  const discountById = new Map(
    ((discountRows as DiscountRow[]) ?? []).map((d) => [d.id, mapDiscount(d)])
  );

  const orders: AdminEventOrder[] = tickets.map((t) => ({
    ticketId: t.id,
    username: usernameById.get(t.user_id) ?? "-",
    buyerName: t.buyer_name ?? null,
    quantity: t.quantity,
    pricePaidCents: toCents(Number(t.price_paid)),
    feeCents: Number(t.application_fee_cents ?? 0),
    feeVatCents: Number(t.application_fee_vat_cents ?? 0),
    discountCode: t.discount_id ? (discountById.get(t.discount_id)?.code ?? null) : null,
    refunded: t.refunded,
    checkedInAt: t.checked_in_at,
    purchasedAt: t.purchased_at,
  }));

  // Refunded orders gave the money back, so they're excluded from every total
  // below - same convention as /admin/billing.
  const live = orders.filter((o) => !o.refunded);
  const refunded = orders.filter((o) => o.refunded);

  const stats = {
    ordersCount: orders.length,
    ticketsSold: live.reduce((sum, o) => sum + o.quantity, 0),
    grossCents: live.reduce((sum, o) => sum + o.pricePaidCents, 0),
    feeCents: live.reduce((sum, o) => sum + o.feeCents, 0),
    feeVatCents: live.reduce((sum, o) => sum + o.feeVatCents, 0),
    netToArtistCents: live.reduce((sum, o) => sum + (o.pricePaidCents - o.feeCents), 0),
    refundedOrders: refunded.length,
    refundedCents: refunded.reduce((sum, o) => sum + o.pricePaidCents, 0),
    checkedInCount: live.filter((o) => o.checkedInAt).length,
    savesCount: savesCount ?? 0,
    clicksCount,
    sharesCount,
  };

  // Grouped by discount_id (not the code string) so two different codes that
  // happen to share text can never merge into one row.
  const discountUsageById = new Map<string, { timesUsed: number; discountGivenCents: number }>();
  for (const t of tickets) {
    if (t.refunded || !t.discount_id) continue;
    const undiscountedCents = toCents(event.price) * t.quantity;
    const paidCents = toCents(Number(t.price_paid));
    const givenCents = Math.max(undiscountedCents - paidCents, 0);
    const existing = discountUsageById.get(t.discount_id);
    if (existing) {
      existing.timesUsed += 1;
      existing.discountGivenCents += givenCents;
    } else {
      discountUsageById.set(t.discount_id, { timesUsed: 1, discountGivenCents: givenCents });
    }
  }
  const discountUsage: AdminEventDiscountUsage[] = [...discountUsageById.entries()]
    .map(([discountId, agg]) => {
      const discount = discountById.get(discountId);
      return {
        code: discount?.code ?? "(deleted code)",
        type: discount?.type ?? ("fixed" as const),
        value: discount?.value ?? 0,
        timesUsed: agg.timesUsed,
        discountGivenCents: agg.discountGivenCents,
      };
    })
    .sort((a, b) => b.timesUsed - a.timesUsed);

  // Grouped by UTC calendar day of purchase, oldest first - a simple sales
  // timeline without pulling in a charting library.
  const dailyMap = new Map<string, { tickets: number; revenueCents: number }>();
  for (const o of live) {
    const day = o.purchasedAt.slice(0, 10);
    const existing = dailyMap.get(day);
    if (existing) {
      existing.tickets += o.quantity;
      existing.revenueCents += o.pricePaidCents;
    } else {
      dailyMap.set(day, { tickets: o.quantity, revenueCents: o.pricePaidCents });
    }
  }
  const dailySales: AdminEventDaySales[] = [...dailyMap.entries()]
    .map(([day, v]) => ({ day, ...v }))
    .sort((a, b) => a.day.localeCompare(b.day));

  return { event, stats, orders, discountUsage, dailySales };
}

export function adminClient() {
  return createAdminClient();
}

export interface AdminReportRow {
  id: string;
  reason: string;
  detail: string | null;
  status: string;
  adminNote: string | null;
  createdAt: string;
  reporterUsername: string | null;
  postId: string;
  postHidden: boolean;
  postCaption: string;
  postHeadline: string | null;
  postMediaUrl: string | null;
  postMediaType: string;
  postArtistName: string;
  postArtistId: string | null;
  postEventId: string | null;
}

export async function fetchContentReports(admin: SupabaseClient): Promise<AdminReportRow[]> {
  const { data, error } = await admin
    .from("content_reports")
    .select(
      "id, reason, detail, status, admin_note, created_at, reporter:profiles!content_reports_reporter_id_fkey(username), content_posts(id, caption, headline, media_url, media_type, artist_name, artist_id, event_id, hidden_at)"
    )
    .order("created_at", { ascending: false });

  // 42P01 = addendum_031 not run yet. Empty queue beats a thrown admin panel.
  if (error) {
    if (error.code !== "42P01") console.error("fetchContentReports failed:", error);
    return [];
  }

  type Row = {
    id: string;
    reason: string;
    detail: string | null;
    status: string;
    admin_note: string | null;
    created_at: string;
    reporter: { username: string } | null;
    content_posts: {
      id: string;
      caption: string;
      headline: string | null;
      media_url: string | null;
      media_type: string;
      artist_name: string;
      artist_id: string | null;
      event_id: string | null;
      hidden_at: string | null;
    } | null;
  };

  return ((data ?? []) as unknown as Row[])
    // A report whose post was hard-deleted has nothing to act on.
    .filter((r) => r.content_posts)
    .map((r) => ({
      id: r.id,
      reason: r.reason,
      detail: r.detail,
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reporterUsername: r.reporter?.username ?? null,
      postId: r.content_posts!.id,
      postHidden: Boolean(r.content_posts!.hidden_at),
      postCaption: r.content_posts!.caption,
      postHeadline: r.content_posts!.headline,
      postMediaUrl: r.content_posts!.media_url,
      postMediaType: r.content_posts!.media_type,
      postArtistName: r.content_posts!.artist_name,
      postArtistId: r.content_posts!.artist_id,
      postEventId: r.content_posts!.event_id,
    }));
}

// Fan-initiated refund requests (#146) for the /admin/refunds queue. Joins the
// ticket, its event and the buyer so the admin can judge and act without hunting.
export interface AdminRefundRow {
  id: string;
  reason: string | null;
  status: string;
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  buyerId: string | null;
  buyerUsername: string | null;
  ticketId: string;
  pricePaidCents: number;
  quantity: number;
  ticketRefunded: boolean;
  ticketCheckedIn: boolean;
  eventId: string | null;
  eventTitle: string | null;
  eventDate: string | null;
}

export async function fetchRefundRequests(admin: SupabaseClient): Promise<AdminRefundRow[]> {
  const { data, error } = await admin
    .from("refund_requests")
    .select(
      "id, reason, status, admin_note, created_at, resolved_at, user_id, buyer:profiles!refund_requests_user_id_fkey(username), tickets(id, price_paid, quantity, refunded, checked_in_at, event_id, events(title, event_date))"
    )
    .order("created_at", { ascending: false });

  // 42P01 = addendum_056 not run yet. Empty queue beats a thrown admin panel.
  if (error) {
    if (error.code !== "42P01") console.error("fetchRefundRequests failed:", error);
    return [];
  }

  type Row = {
    id: string;
    reason: string | null;
    status: string;
    admin_note: string | null;
    created_at: string;
    resolved_at: string | null;
    user_id: string | null;
    buyer: { username: string } | null;
    tickets: {
      id: string;
      price_paid: number | string;
      quantity: number;
      refunded: boolean;
      checked_in_at: string | null;
      event_id: string | null;
      events: { title: string; event_date: string } | null;
    } | null;
  };

  return ((data ?? []) as unknown as Row[])
    // A request whose ticket was hard-deleted has nothing to act on.
    .filter((r) => r.tickets)
    .map((r) => ({
      id: r.id,
      reason: r.reason,
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
      buyerId: r.user_id,
      buyerUsername: r.buyer?.username ?? null,
      ticketId: r.tickets!.id,
      pricePaidCents: Math.round(Number(r.tickets!.price_paid) * 100),
      quantity: r.tickets!.quantity,
      ticketRefunded: r.tickets!.refunded,
      ticketCheckedIn: Boolean(r.tickets!.checked_in_at),
      eventId: r.tickets!.event_id,
      eventTitle: r.tickets!.events?.title ?? null,
      eventDate: r.tickets!.events?.event_date ?? null,
    }));
}

export async function fetchOpenReportCount(admin: SupabaseClient): Promise<number> {
  const { count, error } = await admin
    .from("content_reports")
    .select("id", { count: "exact", head: true })
    .eq("status", "open");
  if (error) return 0;
  return count ?? 0;
}

export interface AdminFeedbackRow {
  id: string;
  type: string;
  message: string;
  route: string | null;
  status: string;
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  contactEmail: string | null;
  roleAtSubmission: string | null;
  /** Null once the account has been deleted - the message deliberately stays. */
  userId: string | null;
  username: string | null;
}

export async function fetchAllFeedback(admin: SupabaseClient): Promise<AdminFeedbackRow[]> {
  const { data, error } = await admin
    .from("feedback")
    .select(
      // The FK must be named explicitly: feedback references profiles twice
      // (user_id and resolved_by), so a bare profiles(username) is ambiguous
      // and PostgREST refuses it. Same fix as the notifications actor join.
      "id, type, message, route, status, admin_note, created_at, resolved_at, contact_email, role_at_submission, user_id, author:profiles!feedback_user_id_fkey(username)"
    )
    .order("created_at", { ascending: false });

  // 42P01 = addendum_027 hasn't been run yet. An empty tab is a better failure
  // than the whole admin panel throwing.
  if (error) {
    if (error.code !== "42P01") console.error("fetchAllFeedback failed:", error);
    return [];
  }

  type Row = {
    id: string;
    type: string;
    message: string;
    route: string | null;
    status: string;
    admin_note: string | null;
    created_at: string;
    resolved_at: string | null;
    contact_email: string | null;
    role_at_submission: string | null;
    user_id: string | null;
    author: { username: string } | null;
  };

  return ((data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id,
    type: r.type,
    message: r.message,
    route: r.route,
    status: r.status,
    adminNote: r.admin_note,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    contactEmail: r.contact_email,
    roleAtSubmission: r.role_at_submission,
    userId: r.user_id,
    username: r.author?.username ?? null,
  }));
}

// Just the number for the dashboard box. Counts what is still ACTIONABLE
// rather than everything ever sent - a total nobody can act on is decoration.
export async function fetchOpenFeedbackCount(admin: SupabaseClient): Promise<number> {
  const { count, error } = await admin
    .from("feedback")
    .select("id", { count: "exact", head: true })
    .in("status", ["new", "open"]);

  if (error) return 0;
  return count ?? 0;
}

export interface AdminUserDetail {
  id: string;
  email: string;
  username: string;
  role: string;
  /** "promoter" | "venue" for an active pro account, else null (#88). */
  proType: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  emailConfirmedAt: string | null;
  /** Which sign-in methods are attached - "email", "google", or both. */
  providers: string[];
  onboardingComplete: boolean;
  /**
   * Age, not the date itself. The admin panel is the only place date_of_birth
   * is readable at all (addendum_018 took it off the public API), and the
   * reason it is collected is the 16+ gate - which age answers and a birthday
   * does not improve on.
   */
  age: number | null;
  artistName: string | null;
  artistBio: string | null;
  artistPhotoUrl: string | null;
  artistStatus: string | null;
  evidenceSubmitted: boolean;
  followerCount: number;
  socials: { label: string; value: string }[];
  stripeConnected: boolean;
  stripePayoutsReady: boolean;
  deletionRequestedAt: string | null;
  deletedAt: string | null;
  ticketsBought: number;
  ticketsAttended: number;
  totalSpentCents: number;
  showsCreated: number;
  followingCount: number;
  /** Events this person has liked/saved (#58). */
  likedCount: number;
  recentTickets: {
    id: string;
    eventTitle: string;
    eventDate: string;
    quantity: number;
    pricePaidCents: number;
    refunded: boolean;
    checkedIn: boolean;
    purchasedAt: string;
  }[];
}

function ageFrom(dob: string | null): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

// Everything about one person, on one screen. Reads through the service-role
// client, so it sees the columns addendum_018 hid from everyone else.
export async function fetchUserDetail(
  admin: SupabaseClient,
  userId: string
): Promise<AdminUserDetail | null> {
  const { data: profile } = await admin
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();
  if (!profile) return null;

  const { data: authUser } = await admin.auth.admin.getUserById(userId);

  const [{ data: tickets }, { count: showsCreated }, { count: followingCount }, { count: likedCount }] =
    await Promise.all([
      admin
        .from("tickets")
        .select("id, quantity, price_paid, refunded, checked_in_at, purchased_at, events(title, event_date)")
        .eq("user_id", userId)
        .order("purchased_at", { ascending: false }),
      admin.from("events").select("id", { count: "exact", head: true }).eq("artist_id", userId),
      admin.from("follows").select("id", { count: "exact", head: true }).eq("follower_id", userId),
      admin.from("saved_events").select("event_id", { count: "exact", head: true }).eq("user_id", userId),
    ]);

  type Row = {
    id: string;
    quantity: number;
    price_paid: number;
    refunded: boolean;
    checked_in_at: string | null;
    purchased_at: string;
    events: { title: string; event_date: string } | null;
  };
  const rows = (tickets ?? []) as unknown as Row[];

  const socials = (
    [
      ["Instagram", profile.instagram],
      ["TikTok", profile.tiktok],
      ["Twitter / X", profile.twitter],
      ["Spotify", profile.spotify],
      ["YouTube", profile.youtube],
    ] as const
  )
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => ({ label, value: value as string }));

  return {
    id: userId,
    email: authUser?.user?.email ?? "",
    username: profile.username,
    role: profile.role,
    proType: (profile.pro_type as string | null) ?? null,
    createdAt: profile.created_at,
    lastSignInAt: authUser?.user?.last_sign_in_at ?? null,
    emailConfirmedAt: authUser?.user?.email_confirmed_at ?? null,
    providers: authUser?.user?.identities?.map((i) => i.provider) ?? [],
    onboardingComplete: profile.onboarding_complete ?? true,
    age: ageFrom(profile.date_of_birth),
    artistName: profile.artist_name,
    artistBio: profile.artist_bio,
    artistPhotoUrl: profile.artist_photo_url,
    artistStatus: profile.artist_status,
    evidenceSubmitted: Boolean(profile.evidence_submitted),
    followerCount: profile.follower_count ?? 0,
    socials,
    stripeConnected: Boolean(profile.stripe_account_id),
    stripePayoutsReady: Boolean(profile.stripe_payouts_ready),
    deletionRequestedAt: profile.deletion_requested_at,
    deletedAt: profile.deleted_at,
    // Refunded tickets are excluded from the money and the counts, so the
    // numbers here match what /admin/billing reports rather than quietly
    // disagreeing with it.
    ticketsBought: rows.filter((r) => !r.refunded).reduce((n, r) => n + r.quantity, 0),
    ticketsAttended: rows.filter((r) => r.checked_in_at && !r.refunded).reduce((n, r) => n + r.quantity, 0),
    totalSpentCents: rows
      .filter((r) => !r.refunded)
      .reduce((n, r) => n + toCents(Number(r.price_paid)), 0),
    showsCreated: showsCreated ?? 0,
    followingCount: followingCount ?? 0,
    likedCount: likedCount ?? 0,
    recentTickets: rows.slice(0, 20).map((r) => ({
      id: r.id,
      eventTitle: r.events?.title ?? "Deleted event",
      eventDate: r.events?.event_date ?? "",
      quantity: r.quantity,
      pricePaidCents: toCents(Number(r.price_paid)),
      refunded: r.refunded,
      checkedIn: Boolean(r.checked_in_at),
      purchasedAt: r.purchased_at,
    })),
  };
}

// Artist ↔ existing-gig matching (#153). A gig imported/created before its
// artist signed up has artist_id null and isn't in event_artists, so the artist
// can't post to it. This suggests the links: an approved artist whose handle
// matches an untagged event's headliner (events.artist_name) or its lineup. The
// admin approves each (safer than auto-tagging by name, which could mis-attribute
// a gig to a same-named artist). Approving inserts the event_artists row, which
// is exactly what puts the show on their profile and lets them post.
export interface TagSuggestion {
  event: { id: string; title: string; date: string; venue: string };
  artist: { id: string; name: string };
  via: "headliner" | "lineup";
}

function normName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export async function fetchTagSuggestions(admin: SupabaseClient): Promise<TagSuggestion[]> {
  const [artistsRes, eventsRes, tagsRes] = await Promise.all([
    admin.from("profiles").select("id, username, artist_name").eq("artist_status", "approved"),
    admin
      .from("events")
      .select("id, title, artist_name, artist_id, event_date, venue, lineup")
      .eq("cancelled", false),
    admin.from("event_artists").select("event_id, profile_id"),
  ]);

  const tagged = new Set(
    (tagsRes.data ?? []).map((t) => `${t.event_id}:${t.profile_id}`)
  );

  // Both the display name and the username count as a handle a gig might be
  // billed under.
  const byHandle = new Map<string, { id: string; name: string }>();
  for (const a of artistsRes.data ?? []) {
    const id = a.id as string;
    const name = (a.artist_name as string | null) ?? (a.username as string);
    for (const handle of [a.artist_name as string | null, a.username as string | null]) {
      if (handle && handle.trim()) byHandle.set(normName(handle), { id, name });
    }
  }

  const out: TagSuggestion[] = [];
  for (const e of eventsRes.data ?? []) {
    const eventId = e.id as string;
    const ownerId = e.artist_id as string | null;
    const seen = new Set<string>();
    const consider = (artist: { id: string; name: string } | undefined, via: "headliner" | "lineup") => {
      if (!artist || artist.id === ownerId || seen.has(artist.id)) return;
      if (tagged.has(`${eventId}:${artist.id}`)) return;
      seen.add(artist.id);
      out.push({
        event: { id: eventId, title: e.title as string, date: e.event_date as string, venue: e.venue as string },
        artist,
        via,
      });
    };
    consider(byHandle.get(normName((e.artist_name as string) ?? "")), "headliner");
    for (const l of (e.lineup as string[] | null) ?? []) {
      if (l && l.trim()) consider(byHandle.get(normName(l)), "lineup");
    }
  }

  // Soonest shows first — the ones an artist most wants to post about.
  return out.sort((a, b) => a.event.date.localeCompare(b.event.date));
}

// ---------------------------------------------------------------- attribution

export interface AttributionFunnelRow {
  campaign: string;
  source: string;
  /** How it was placed, from utm_medium — bio, story, qr, dm, paid_social. For
   *  organic links this is the dimension that actually matters: "Instagram" is
   *  not an answer, "Instagram bio vs Instagram story" is. */
  medium: string;
  /** The audience, from utm_term = Meta's {{adset.name}}. Kept as its own
   *  dimension because "which audience worked" is the question a campaign with
   *  more than one ad set is actually asking. */
  adSet: string;
  /** The specific ad, from utm_content. */
  ad: string;
  signups: number;
  /** Of those signups, how many chose the artist role. */
  artists: number;
  /** Of those artists, how many we have approved. */
  approved: number;
  /** Of those artists, how many actually listed a show — the outcome the artist
   *  campaign is really buying. */
  listed: number;
  lastSignup: string;
}

export interface AttributionSummary {
  rows: AttributionFunnelRow[];
  /** Signups that arrived carrying a campaign tag. */
  attributed: number;
  /** Every account, so the tagged share reads as a proportion, not a bare count. */
  totalUsers: number;
}

// The funnel per ad, assembled from three small reads rather than a database
// view: the volumes here are tens of rows, and keeping the joins in TypeScript
// means no second migration every time this table wants another column.
export async function fetchSignupAttribution(admin: SupabaseClient): Promise<AttributionSummary> {
  const [{ data: attribution }, { data: eventArtists }, { count: totalUsers }] = await Promise.all([
    admin
      .from("signup_attribution")
      .select("user_id, source, medium, campaign, content, term, created_at, profiles!inner(role, artist_status)")
      .order("created_at", { ascending: false }),
    // Who has ever listed a show. Tickets sold would be the better outcome, but
    // listing is the thing the artist ads actually ask for.
    admin.from("events").select("artist_id").not("artist_id", "is", null),
    admin.from("profiles").select("*", { count: "exact", head: true }).is("deleted_at", null),
  ]);

  const hasListed = new Set((eventArtists ?? []).map((e) => e.artist_id as string));

  // Meta URL-encodes the names it substitutes into {{campaign.name}} and
  // friends, so an ad set called "New Traffic Ad Set" arrives as
  // "New%20Traffic%20Ad%20Set". Decode for display rather than making people
  // read percent escapes, and fall back to the raw value if it is not valid
  // encoding (a stray % in a campaign name would otherwise throw).
  const decodeTag = (value: string | null): string | null => {
    if (!value) return null;
    try {
      return decodeURIComponent(value.replace(/\+/g, " "));
    } catch {
      return value;
    }
  };

  type EmbeddedProfile = { role: string; artist_status: string | null };
  type Joined = {
    user_id: string;
    source: string | null;
    medium: string | null;
    campaign: string | null;
    content: string | null;
    term: string | null;
    created_at: string;
    // PostgREST can type an embedded to-one either way through the JS client.
    profiles: EmbeddedProfile | EmbeddedProfile[];
  };

  const byAd = new Map<string, AttributionFunnelRow>();

  for (const raw of (attribution ?? []) as unknown as Joined[]) {
    const profile = Array.isArray(raw.profiles) ? raw.profiles[0] : raw.profiles;
    if (!profile) continue;

    const campaign = decodeTag(raw.campaign) ?? "(no campaign)";
    const source = decodeTag(raw.source) ?? "(unknown)";
    const medium = decodeTag(raw.medium) ?? "(no medium)";
    const adSet = decodeTag(raw.term) ?? "(no ad set tag)";
    const ad = decodeTag(raw.content) ?? "(no ad tag)";
    // JSON rather than a delimiter: these names come from Meta and may contain
    // anything a person typed into Ads Manager.
    const key = JSON.stringify([campaign, source, medium, adSet, ad]);

    const row = byAd.get(key) ?? {
      campaign,
      source,
      medium,
      adSet,
      ad,
      signups: 0,
      artists: 0,
      approved: 0,
      listed: 0,
      // Rows arrive newest-first, so the first one seen for a key is the latest.
      lastSignup: raw.created_at,
    };

    row.signups += 1;
    const isArtist = profile.role === "artist" || profile.role === "admin";
    if (isArtist) {
      row.artists += 1;
      if (profile.artist_status === "approved") row.approved += 1;
      if (hasListed.has(raw.user_id)) row.listed += 1;
    }
    byAd.set(key, row);
  }

  const rows = [...byAd.values()].sort((a, b) => b.signups - a.signups);
  return {
    rows,
    attributed: rows.reduce((sum, r) => sum + r.signups, 0),
    totalUsers: totalUsers ?? 0,
  };
}
