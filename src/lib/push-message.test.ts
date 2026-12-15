import { describe, expect, it } from "vitest";
import { getMessages, translate } from "@/lib/i18n/config";
import type { AppNotification, NotificationType } from "@/lib/notifications";
import { apnsPayload, pushMessages } from "./push-message";

const t = (key: string, vars?: Record<string, string | number>) =>
  translate(getMessages("en"), key, vars);

let n = 0;
const row = (type: NotificationType, extra: Partial<AppNotification> = {}): AppNotification => ({
  id: `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`,
  type,
  createdAt: new Date(1_700_000_000_000 + n).toISOString(),
  readAt: null,
  eventId: null,
  eventTitle: null,
  eventDate: null,
  actorName: "Ana",
  actorId: "ana",
  payload: null,
  ...extra,
});
const show = { eventId: "e1", eventTitle: "Neon Sundays" };

describe("pushMessages", () => {
  it("says what the bell says, with the detail on its own line", () => {
    const [m] = pushMessages([row("event_upcoming", show)], t);
    expect(m.body).toBe("Neon Sundays is tomorrow\nYour ticket is in the Tickets tab.");
    expect(m.path).toBe("/e/e1?layout=page");
  });

  it("buzzes once when one person buys two tickets", () => {
    const rows = [row("ticket_sold", show), row("ticket_sold", show)];
    const messages = pushMessages(rows, t);
    expect(messages).toHaveLength(1);
    expect(messages[0].ids.sort()).toEqual(rows.map((r) => r.id).sort());
  });

  it("folds a burst of sales into a tally, per show", () => {
    const burst = Array.from({ length: 30 }, (_, i) =>
      row("ticket_sold", { ...show, actorName: `Fan ${i}` })
    );
    const messages = pushMessages([...burst, row("ticket_sold", { eventId: "e2", eventTitle: "Other" })], t);
    expect(messages).toHaveLength(2);
    expect(messages.map((m) => m.body)).toContain(
      "30 new ticket sales for Neon Sundays\nSee who bought in Manage Show."
    );
  });

  it("skips what was already read in the app", () => {
    expect(pushMessages([row("new_follower", { readAt: "2026-12-15T10:00:00Z" })], t)).toEqual([]);
  });

  it("opens the bell when there is nothing better, and the claim page for a ticket", () => {
    expect(pushMessages([row("new_follower")], t)[0].path).toBe("/notifications");
    expect(
      pushMessages([row("ticket_offer", { ...show, payload: { token: "tok" } })], t)[0].path
    ).toBe("/claim/tok");
  });

  it("stays under Apple's 4 KB however much is in it", () => {
    const rows = Array.from({ length: 400 }, () =>
      row("ticket_sold", { eventId: "e1", eventTitle: "🎸".repeat(900) })
    );
    for (const m of pushMessages(rows, t)) {
      expect(Buffer.byteLength(JSON.stringify(apnsPayload(m, 400)))).toBeLessThan(4096);
    }
  });
});
