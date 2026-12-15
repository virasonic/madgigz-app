// The door's guest list: who holds a ticket for a show, so the person on the
// door can find someone whose phone died (or who never got the email) and
// check them in by hand. One shape for both scanners - the organiser's own
// /profile/scan (tickets read through RLS) and the token-scoped /door/<token>
// (a server action with the service-role client) - because it is one list.
//
// Deliberately narrow: a door link is held by an anonymous phone, so this is
// the ticket, who it's for, the seat and the type. No price, no email, no id
// of the buyer - the name is what the door needs to say "yes, that's me".
export interface GuestEntry {
  ticketId: string;
  /** The buyer's MadGigz username - what the fan tells the door. */
  username: string;
  /** The name given at guest checkout (#240); null when bought with an account. */
  name: string | null;
  /** People on this ticket row (1 since #150 split rows per seat; older rows may carry more). */
  quantity: number;
  /** Seat number within the order (#150), null on pre-split rows. */
  seat: number | null;
  /** The price tier the seat was bought at (#151), null for single-price shows. */
  tierName: string | null;
  checkedInAt: string | null;
}

// The door types what it hears, so "garcia" has to find "García": the match
// ignores case, accents, doubled spaces and a leading @.
function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

/** Guests whose name or username contains the query; everyone when it's blank. */
export function filterGuests(guests: GuestEntry[], query: string): GuestEntry[] {
  const q = normalise(query);
  if (!q) return guests;
  return guests.filter(
    (g) => normalise(g.username).includes(q) || normalise(g.name ?? "").includes(q)
  );
}

/**
 * Alphabetical by the name shown, then by seat, so a group's tickets sit together
 * under one name. Not "unchecked first": a list that reorders under the
 * door's thumb the moment they tap Check in is worse than a stable one.
 */
export function sortGuests(guests: GuestEntry[]): GuestEntry[] {
  return [...guests].sort(
    (a, b) =>
      (a.name ?? a.username).localeCompare(b.name ?? b.username, undefined, {
        sensitivity: "base",
      }) ||
      a.username.localeCompare(b.username) ||
      (a.seat ?? 0) - (b.seat ?? 0) ||
      a.ticketId.localeCompare(b.ticketId)
  );
}

/** A show the logged-in scanner can open the guest list for, before any scan. */
export interface ScanEventOption {
  id: string;
  title: string;
  venue: string;
  /** YYYY-MM-DD */
  date: string;
}
