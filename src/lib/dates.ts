import type { Locale } from "@/lib/i18n/config";

// The app's language mapped to a BCP-47 locale for date formatting. Spanish
// gets es-ES ("viernes 15 agosto"); English stays en-GB to keep the
// day-then-month order English readers expect. Pass the result straight to
// toLocaleDateString. Always pair it with timeZone: "UTC" when formatting an
// event date string, so a negative-offset browser doesn't shift the day back.
export function dateLocale(locale: Locale): string {
  return locale === "es" ? "es-ES" : "en-GB";
}

// Today's calendar date (YYYY-MM-DD) where the shows are. Event dates are plain
// Madrid dates, so "is this in the past?" has to be asked in Madrid time, not
// in the server's UTC - which is still yesterday for the first hours of the day.
export function todayInMadrid(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(now);
}

// A show's date may be corrected, but not MOVED into the past. The payout hold
// is "7 days after the show" (src/lib/payouts.ts), so backdating a show with
// sales would make its takings look releasable for a night that hasn't
// happened. Re-saving an already-past show with its date untouched stays fine.
export function movesDateIntoPast(currentDate: string, nextDate: string, now?: Date): boolean {
  return nextDate !== currentDate && nextDate < todayInMadrid(now);
}


// "Thu 10 Dec" / "jue 10 dic" - the compact form for a tile or a list row, where
// the full weekday-and-year form of the event page would crowd the line.
export function shortEventDate(isoDate: string, locale: Locale): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(dateLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The Friday-to-Sunday a "This weekend" chip means, as inclusive YYYY-MM-DD
// bounds. Monday to Thursday it is the coming weekend; from Friday it is the
// one already under way, starting today so a Saturday visitor still sees
// tonight's shows rather than next week's.
export function weekendRange(today: string): [string, string] {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat
  if (dow === 0) return [today, today];
  if (dow >= 5) return [today, addDays(today, 7 - dow)];
  const friday = addDays(today, 5 - dow);
  return [friday, addDays(friday, 2)];
}

// Shows bucketed by calendar day, in date order, keyed by the long day label
// ("viernes 15 agosto") the This Week pane and Explore's list view both head
// their groups with.
export function groupEventsByDay<T extends { date: string }>(
  items: T[],
  dl: string
): [string, T[]][] {
  const groups = new Map<string, T[]>();
  [...items]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((event) => {
      const key = new Date(event.date).toLocaleDateString(dl, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      });
      const existing = groups.get(key) ?? [];
      existing.push(event);
      groups.set(key, existing);
    });
  return Array.from(groups.entries());
}
