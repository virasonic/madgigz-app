import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApnsEnvironment, ApnsMessage, ApnsResult } from "./apns";

// What Apple answers, per environment and token.
let apple: (environment: ApnsEnvironment, token: string) => ApnsResult;
const asked: string[] = [];
vi.mock("./apns", () => ({
  sendApns: async (_c: unknown, environment: ApnsEnvironment, messages: ApnsMessage[]) =>
    messages.map((m) => {
      asked.push(`${environment}:${m.token}`);
      return apple(environment, m.token);
    }),
}));
const { dispatchPushes } = await import("./push-dispatch");

const sent: ApnsResult = { outcome: "sent", reason: "" };
const config = { keyId: "k", teamId: "t", privateKey: "p" };

// Just enough of supabase-js: records writes, answers reads from fixtures.
function fakeAdmin(devices: { token: string; user_id: string; environment: ApnsEnvironment }[]) {
  const batches = [["n-ana", "n-beto"], []];
  const writes: string[] = [];
  const notifications = ["ana", "beto"].map((u) => ({
    id: `n-${u}`,
    recipient_id: u,
    type: "new_follower",
    created_at: "2026-12-15T10:00:00Z",
    read_at: null,
    event_id: null,
    actor_id: "x",
    payload: null,
    events: null,
    actor: { artist_name: null, username: "cleo" },
  }));
  const reads = (data: unknown) => {
    const q: Record<string, unknown> = { then: (f: (r: unknown) => void) => f({ data, error: null }) };
    for (const m of ["select", "eq", "in", "order"]) q[m] = () => q;
    return q;
  };
  const admin = {
    rpc: async (name: string) => ({
      data: name === "claim_push_queue" ? (batches.shift() ?? []) : [],
      error: null,
    }),
    from: (table: string) => ({
      select: () =>
        reads(
          table === "notifications"
            ? notifications
            : devices.map((d) => ({ ...d, app_id: "app", locale: "es" }))
        ),
      delete: () => ({
        in: async (_: string, values: string[]) => {
          writes.push(`delete ${table} ${[...values].sort().join(",")}`);
          return { error: null };
        },
      }),
      update: (patch: { environment: string }) => ({
        eq: async (_: string, token: string) => {
          writes.push(`${token} is ${patch.environment}`);
          return { error: null };
        },
      }),
    }),
  };
  return { admin: admin as unknown as SupabaseClient, writes };
}

const run = (admin: SupabaseClient) => dispatchPushes(admin, config, Date.now() + 5_000);

describe("dispatchPushes", () => {
  beforeEach(() => void (asked.length = 0));

  it("sends and clears the queue", async () => {
    apple = () => sent;
    const { admin, writes } = fakeAdmin([{ token: "A", user_id: "ana", environment: "production" }]);
    expect(await run(admin)).toMatchObject({ claimed: 2, sent: 1, retrying: 0 });
    // Beto has no phone any more; his row is finished with too.
    expect(writes).toEqual(["delete push_queue n-ana,n-beto"]);
  });

  it("finds an Xcode build on the sandbox and remembers it", async () => {
    apple = (env) => (env === "sandbox" ? sent : { outcome: "wrong-environment", reason: "BadDeviceToken" });
    const { admin, writes } = fakeAdmin([{ token: "A", user_id: "ana", environment: "production" }]);
    expect((await run(admin)).sent).toBe(1);
    expect(asked).toEqual(["production:A", "sandbox:A"]);
    expect(writes).toContain("A is sandbox");
  });

  it("forgets a phone neither service knows", async () => {
    apple = () => ({ outcome: "wrong-environment", reason: "BadDeviceToken" });
    const { admin, writes } = fakeAdmin([{ token: "A", user_id: "ana", environment: "production" }]);
    expect((await run(admin)).sent).toBe(0);
    expect(writes).toContain("delete push_devices A");
  });

  it("keeps only the people nothing reached for a retry", async () => {
    apple = (_, token) => (token === "A2" ? sent : { outcome: "retry", reason: "ServiceUnavailable" });
    const { admin, writes } = fakeAdmin([
      { token: "A1", user_id: "ana", environment: "production" },
      { token: "A2", user_id: "ana", environment: "production" },
      { token: "B", user_id: "beto", environment: "production" },
    ]);
    await run(admin);
    expect(writes).toEqual(["delete push_queue n-ana"]);
  });
});
