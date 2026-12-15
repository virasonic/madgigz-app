import {
  type AppNotification,
  describeGroup,
  groupNotifications,
  notificationPath,
  type Translate,
} from "@/lib/notifications";

// Turns one person's freshly written notifications into what their phone shows
// (#253). Pure, so the wording is testable without a phone or a database.

export interface PushMessage {
  body: string;
  /** In-app path a tap opens. Always starts with "/". */
  path: string;
  /** iOS stacks pushes with the same thread id. */
  thread: string;
  /** The rows this push stands for, so a tap can mark them read. */
  ids: string[];
}

// Apple refuses a payload over 4 KB. An id is 36 characters, so a night of
// ticket sales folded into one push must not carry all of theirs.
const MAX_IDS = 20;
const MAX_BODY = 240;

/**
 * Grouped exactly like the bell ("12 new ticket sales for X"), so a burst is
 * one buzz. Two lines that would read identically - the same person buying two
 * tickets - are sent once.
 *
 * No title: iOS puts the app's name there, and a title is cut at one line while
 * the body wraps, which is where a long gig name needs to be.
 */
export function pushMessages(list: AppNotification[], t: Translate): PushMessage[] {
  const byBody = new Map<string, PushMessage>();

  for (const group of groupNotifications(list.filter((n) => !n.readAt))) {
    const { title, detail } = describeGroup(group, t);
    const body = clip(detail ? `${title}\n${detail}` : title);
    const ids =
      group.count === 1
        ? [group.latest.id]
        : list
            .filter((n) => n.type === group.type && n.eventId === group.latest.eventId)
            .map((n) => n.id);

    const same = byBody.get(body);
    if (same) {
      same.ids = [...same.ids, ...ids].slice(0, MAX_IDS);
      continue;
    }
    byBody.set(body, {
      body,
      // The bell itself when there is nothing more specific to open - a tap
      // that does nothing feels broken.
      path: notificationPath(group.latest) ?? "/notifications",
      thread: `${group.type}:${group.latest.eventId ?? "-"}`,
      ids: ids.slice(0, MAX_IDS),
    });
  }
  return [...byBody.values()];
}

function clip(text: string): string {
  const chars = [...text];
  return chars.length <= MAX_BODY ? text : `${chars.slice(0, MAX_BODY - 1).join("").trimEnd()}…`;
}

/** The JSON Apple takes. Everything beside `aps` reaches the app on a tap. */
export function apnsPayload(m: PushMessage, badge: number): object {
  return {
    aps: {
      alert: { body: m.body },
      sound: "default",
      badge,
      "thread-id": m.thread,
    },
    path: m.path,
    ids: m.ids,
  };
}
