import Link from "next/link";
import {
  adminClient,
  fetchDashboardStats,
  fetchOpenFeedbackCount,
  fetchOpenReportCount,
  fetchStorageUsage,
  requireAdmin,
} from "@/lib/supabase/admin-queries";

// Supabase Pro includes ~100GB of file storage; we show usage against it so the
// number reads as "how much headroom is left", not just an absolute size.
const STORAGE_QUOTA_BYTES = 100 * 1024 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function StatCard({ label, value, href }: { label: string; value: string; href?: string }) {
  const body = (
    <>
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-2 font-display text-3xl text-foreground">{value}</p>
    </>
  );

  // A count you can act on should take you to the thing you'd act on.
  return href ? (
    <Link href={href} className="rounded-2xl bg-surface p-5 transition-colors hover:bg-surface-raised">
      {body}
    </Link>
  ) : (
    <div className="rounded-2xl bg-surface p-5">{body}</div>
  );
}

const DAY_MS = 86_400_000;

// The last `n` calendar days ending today, newest first, as YYYY-MM-DD strings.
// Enumerated from noon UTC so a DST change never skips or repeats a day.
function recentDays(todayStr: string, n: number): string[] {
  const base = new Date(`${todayStr}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(base.getTime() - i * DAY_MS).toISOString().slice(0, 10));
}

// Date-range pills shared by the two by-day panels. Plain links on ?range, so the
// whole thing stays a server component - no client JS for a four-way toggle.
function RangeTabs({ current }: { current: number | "all" }) {
  const options: (number | "all")[] = [7, 30, 90, "all"];
  return (
    <div className="flex gap-1">
      {options.map((o) => (
        <Link
          key={String(o)}
          href={`/admin?range=${o}`}
          className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
            o === current ? "bg-primary text-foreground" : "bg-background text-muted hover:text-foreground"
          }`}
        >
          {o === "all" ? "All" : `${o}d`}
        </Link>
      ))}
    </div>
  );
}

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  await requireAdmin();
  const { range: rangeParam } = await searchParams;
  const admin = adminClient();
  const [stats, openFeedback, openReports, storage, artists, fans] = await Promise.all([
    fetchDashboardStats(admin),
    fetchOpenFeedbackCount(admin),
    fetchOpenReportCount(admin),
    fetchStorageUsage(admin),
    // Community growth: how many artists vs fans, to watch the two sides of the
    // marketplace grow (the Signups-by-day panel below tracks the rate). head +
    // count:exact returns just the number, no rows. Promoters/venues are
    // role="fan" with a pro_accounts row, so they fall under Fans here.
    admin.from("profiles").select("*", { count: "exact", head: true }).eq("role", "artist"),
    admin.from("profiles").select("*", { count: "exact", head: true }).eq("role", "fan"),
  ]);

  const storagePercent = (storage.totalBytes / STORAGE_QUOTA_BYTES) * 100;

  // The by-day panels share one range (default last 7 days). "all" spans from the
  // first day with data to today, capped so a long-lived account can't render a
  // thousand rows.
  const ALL_CAP_DAYS = 365;
  const range: number | "all" =
    rangeParam === "all" ? "all" : [7, 30, 90].includes(Number(rangeParam)) ? Number(rangeParam) : 7;

  const salesMap = new Map(stats.salesByDay);
  const signupMap = new Map(stats.signupsByDay);
  const todayMadrid = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  let windowSize: number;
  if (range === "all") {
    const earliest = [...salesMap.keys(), ...signupMap.keys()].sort()[0] ?? todayMadrid;
    const span =
      Math.floor((Date.parse(`${todayMadrid}T00:00:00Z`) - Date.parse(`${earliest}T00:00:00Z`)) / DAY_MS) + 1;
    windowSize = Math.min(ALL_CAP_DAYS, Math.max(1, span));
  } else {
    windowSize = range;
  }

  // Every day in the window, zeros included, so a quiet day reads as a gap rather
  // than vanishing and making the trend look denser than it is.
  const rows = recentDays(todayMadrid, windowSize).map((day) => ({
    day,
    gross: salesMap.get(day)?.grossEuros ?? 0,
    tickets: salesMap.get(day)?.tickets ?? 0,
    signups: signupMap.get(day) ?? 0,
  }));
  const maxGross = Math.max(1, ...rows.map((r) => r.gross));
  const maxSignups = Math.max(1, ...rows.map((r) => r.signups));
  const totalGross = rows.reduce((s, r) => s + r.gross, 0);
  const totalTickets = rows.reduce((s, r) => s + r.tickets, 0);
  const totalSignups = rows.reduce((s, r) => s + r.signups, 0);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-display text-2xl text-foreground">Dashboard</h1>
        <p className="text-sm text-muted">Overview of MadGigz activity.</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-9">
        <StatCard label="Users" value={String(stats.userCount)} href="/admin/users" />
        <StatCard label="Artists" value={String(artists.count ?? 0)} href="/admin/artists" />
        <StatCard label="Fans" value={String(fans.count ?? 0)} href="/admin/users" />
        <StatCard label="Events" value={String(stats.eventCount)} href="/admin/events" />
        <StatCard
          label="Tickets sold"
          // Net of refunds, with the gross total in brackets when they differ.
          value={
            stats.ticketsSoldTotal !== stats.ticketsSold
              ? `${stats.ticketsSold} (${stats.ticketsSoldTotal})`
              : String(stats.ticketsSold)
          }
        />
        <StatCard label="Revenue" value={`€${stats.revenue.toFixed(2)}`} href="/admin/billing" />
        <StatCard
          label="Pending artists"
          value={String(stats.pendingArtistCount)}
          href="/admin/artists"
        />
        {/* Open, not total: these boxes exist to say whether anything needs
            doing, and a lifetime count never changes that answer. */}
        <StatCard label="Open feedback" value={String(openFeedback)} href="/admin/feedback" />
        <StatCard label="Open reports" value={String(openReports)} href="/admin/moderation" />
      </div>

      <div className="rounded-2xl bg-surface p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="font-heading text-lg text-foreground">Storage</h2>
          <span className="text-sm text-muted">
            {formatBytes(storage.totalBytes)} of {formatBytes(STORAGE_QUOTA_BYTES)} used
            {" · "}
            {storagePercent < 0.1 ? "<0.1" : storagePercent.toFixed(1)}%
          </span>
        </div>

        {/* Headroom against the Pro quota. The point of this whole panel (#100)
            is to see the number climb long before it's a problem, and to check
            #96's image downscaling is holding uploads down - not to police a
            bill. Egress/bandwidth isn't queryable from SQL (it's a billing
            metric), so that stays in the Supabase dashboard; this is the file
            footprint, which is the part that only ever grows. */}
        <div className="h-2 w-full overflow-hidden rounded-full bg-background">
          <div
            className="h-2 rounded-full bg-primary-bright"
            style={{ width: `${Math.min(100, Math.max(storagePercent, storage.totalBytes > 0 ? 0.5 : 0))}%` }}
          />
        </div>

        {storage.buckets.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            No files stored yet, or the storage-usage function hasn&apos;t been installed
            (run <code className="text-foreground">addendum_034</code>).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="mt-5 w-full min-w-[360px] text-left text-sm">
              <thead>
                <tr className="border-b border-muted/15 text-muted">
                  <th className="pb-2 font-heading">Bucket</th>
                  <th className="pb-2 text-right font-heading">Files</th>
                  <th className="pb-2 text-right font-heading">Size</th>
                </tr>
              </thead>
              <tbody>
                {storage.buckets.map((b) => (
                  <tr key={b.bucket} className="border-b border-muted/10 last:border-0">
                    <td className="py-2 text-foreground">{b.bucket}</td>
                    <td className="py-2 text-right text-muted tabular-nums">
                      {b.files.toLocaleString()}
                    </td>
                    <td className="py-2 text-right text-foreground tabular-nums">
                      {formatBytes(b.bytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-2xl bg-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-lg text-foreground">
            Sales by day{" "}
            <span className="ml-1 text-sm font-normal text-muted tabular-nums">
              €{totalGross.toFixed(2)} · {totalTickets} {totalTickets === 1 ? "ticket" : "tickets"}
            </span>
          </h2>
          <RangeTabs current={range} />
        </div>
        {totalTickets === 0 ? (
          <p className="text-sm text-muted">No sales in this range.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {rows.map((r) => (
              <div key={r.day} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 text-muted tabular-nums">{r.day}</span>
                <div className="h-2 flex-1 rounded-full bg-background">
                  <div
                    className="h-2 rounded-full bg-primary-bright"
                    style={{ width: `${(r.gross / maxGross) * 100}%` }}
                  />
                </div>
                <span className="w-36 shrink-0 text-right text-foreground tabular-nums">
                  €{r.gross.toFixed(2)} <span className="text-muted">· {r.tickets}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl bg-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-lg text-foreground">
            Signups by day{" "}
            <span className="ml-1 text-sm font-normal text-muted tabular-nums">{totalSignups} total</span>
          </h2>
          <RangeTabs current={range} />
        </div>
        {totalSignups === 0 ? (
          <p className="text-sm text-muted">No signups in this range.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {rows.map((r) => (
              <div key={r.day} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 text-muted tabular-nums">{r.day}</span>
                <div className="h-2 flex-1 rounded-full bg-background">
                  <div
                    className="h-2 rounded-full bg-primary-bright"
                    style={{ width: `${(r.signups / maxSignups) * 100}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-foreground tabular-nums">{r.signups}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
