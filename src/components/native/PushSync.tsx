"use client";

import { useEffect } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import { clearDeliveredPushes, syncPush } from "@/lib/push-client";

// Mounted in the signed-in shell (#253). Keeps this phone registered to whoever
// is signed in and in the language they picked, and takes the number off the
// app icon once there is nothing unread. Never asks for permission - that only
// happens from a button (PushPrompt, or Settings). Renders nothing.
export default function PushSync({ userId, unreadCount }: { userId: string; unreadCount: number }) {
  const { locale } = useT();

  useEffect(() => {
    void syncPush(userId, locale).then((registered) => {
      if (registered && unreadCount === 0) void clearDeliveredPushes();
    });
  }, [userId, locale, unreadCount]);

  return null;
}
