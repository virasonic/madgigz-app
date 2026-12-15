// The name a guest types at checkout (#240): what the door calls them by.
// Stored on the ticket (tickets.buyer_name, addendum_077), never on the
// profile, so it is seen by the organiser and MadGigz and nobody else.

/** Same limit as the check on tickets.buyer_name. */
export const BUYER_NAME_MAX = 80;

/** The name tidied for storage, or null if it isn't one. */
export function cleanBuyerName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw
    .normalize("NFC")
    // Line breaks become spaces; invisible and direction-changing characters go,
    // since they could make one name look like another on the door's screen.
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  if (name.length < 2 || name.length > BUYER_NAME_MAX) return null;
  return /\p{L}/u.test(name) ? name : null;
}

/**
 * True when the database doesn't have the column yet: migrations are run by
 * hand, so the code is live first. 42703 from Postgres, PGRST204 from the API.
 */
export function buyerNameMissing(
  error: { code?: string } | null | undefined
): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}
