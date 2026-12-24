import { useEffect, useState } from "react";
import { listNotifications, NOTIFICATIONS_CHANGED_EVENT } from "@/lib/notifications.functions";

/** How many notifications the member hasn't read. 0 while loading or if the inbox can't be reached. */
export function useUnread(): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => listNotifications()
      .then((list) => { if (live) setUnread((list as { read_at?: string | null }[]).filter((n) => !n.read_at).length); })
      .catch(() => { /* the inbox itself says when it can't load */ });
    void load();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, load);
    return () => { live = false; window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, load); };
  }, []);
  return unread;
}
