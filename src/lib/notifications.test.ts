import { describe, expect, it } from "vitest";
import {
  type AppNotification,
  type NotificationType,
  type Translate,
  describeGroup,
  describeNotification,
  groupNotifications,
} from "./notifications";

// The notifications screen destructures whatever describeNotification returns,
// so a type the running build doesn't know must still come back as a sentence -
// otherwise one row from a newer database takes the whole list down.

// Echoes the key and its variables, so a test reads which string was chosen.
const t: Translate = (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key);

function notification(over: Partial<AppNotification> = {}): AppNotification {
  return {
    id: "n1",
    type: "memory_nudge",
    createdAt: "2026-12-10T03:00:00Z",
    readAt: null,
    eventId: "gig1",
    eventTitle: "Neon Sundays",
    eventDate: "2026-12-09",
    actorName: null,
    actorId: null,
    payload: null,
    ...over,
  };
}

describe("describeNotification", () => {
  it("words the morning-after nudge around the show", () => {
    expect(describeNotification(notification(), t)).toEqual({
      title: 'notifications.memoryNudgeTitle {"what":"Neon Sundays"}',
      detail: "notifications.memoryNudgeDetail",
    });
  });

  it("falls back to a generic line for a type this build doesn't know", () => {
    const fromTheFuture = notification({ type: "something_new" as NotificationType });
    expect(describeNotification(fromTheFuture, t)).toEqual({ title: "notifications.unknown" });
  });
});

describe("grouping", () => {
  it("keeps a memory nudge as its own line, one per gig", () => {
    const groups = groupNotifications([
      notification({ id: "a", eventId: "gig1" }),
      notification({ id: "b", eventId: "gig2", eventTitle: "Sala X" }),
    ]);
    expect(groups.map((g) => g.count)).toEqual([1, 1]);
    expect(describeGroup(groups[1], t).title).toContain("memoryNudgeTitle");
  });

  it("describes a pile of unknown rows without throwing", () => {
    const type = "something_new" as NotificationType;
    const groups = groupNotifications([
      notification({ id: "a", type }),
      notification({ id: "b", type }),
      notification({ id: "c", type }),
    ]);
    expect(groups).toHaveLength(1);
    expect(describeGroup(groups[0], t)).toEqual({ title: "notifications.unknown" });
  });
});
