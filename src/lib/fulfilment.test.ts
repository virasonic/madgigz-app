import { beforeEach, describe, expect, it, vi } from "vitest";

// Only the name step of a guest order (#240): what is written, to which rows,
// and that a database without the column still hands out the ticket.
const writes: { values: unknown; filters: unknown[][] }[] = [];
let nameError: { code: string } | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: "ticket-1", error: null }),
    from: () => ({
      update: (values: unknown) => {
        const write = { values, filters: [] as unknown[][] };
        writes.push(write);
        const query = {
          eq: (...f: unknown[]) => (write.filters.push(f), query),
          is: async (...f: unknown[]) => (write.filters.push(f), { error: nameError }),
        };
        return query;
      },
    }),
  }),
}));
vi.mock("@/lib/guest-checkout", () => ({ sendGuestOrderEmail: vi.fn() }));
vi.mock("@/lib/checkout-holds", () => ({ settleHold: vi.fn() }));

import { fulfilCheckoutSession } from "./fulfilment";

const order = (metadata: Record<string, string>) =>
  ({
    id: "cs_1",
    payment_status: "paid",
    amount_total: 500,
    payment_intent: null,
    metadata: { user_id: "u1", event_id: "e1", quantity: "1", ...metadata },
  }) as unknown as Parameters<typeof fulfilCheckoutSession>[0];

beforeEach(() => {
  writes.length = 0;
  nameError = null;
});

describe("a guest order's name", () => {
  it("goes on that order's tickets, only while the buyer still holds them", async () => {
    await fulfilCheckoutSession(order({ guest: "1", guest_name: "Marta García" }));
    expect(writes).toEqual([
      {
        values: { buyer_name: "Marta García" },
        filters: [
          ["stripe_session_id", "cs_1"],
          ["user_id", "u1"],
          ["buyer_name", null],
        ],
      },
    ]);
  });

  it("is never written for someone buying with an account", async () => {
    await fulfilCheckoutSession(order({ guest: "", guest_name: "Marta García" }));
    expect(writes).toEqual([]);
  });

  it("doesn't cost the guest their ticket when the column isn't there yet", async () => {
    nameError = { code: "42703" };
    const result = await fulfilCheckoutSession(order({ guest: "1", guest_name: "Marta" }));
    expect(result).toEqual({ fulfilled: true, ticketId: "ticket-1" });
  });
});
