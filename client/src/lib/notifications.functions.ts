import { shareInFlight } from '@/lib/in-flight';

// Shared in-flight fetch so two callers opening at once make one request.
export const listNotifications = shareInFlight(async (): Promise<unknown[]> => {
  const r = await fetch('/api/v1/notifications', { credentials: 'include' });
  const j = r.ok ? await r.json() : null;
  return Array.isArray(j) ? j : [];
});
/** Fired when the inbox changes on this page (marked read, or a new entry), so the unread count can refresh. */
export const NOTIFICATIONS_CHANGED_EVENT = 'maal:notifications-changed';

/** Marks the given notification ids read (the server ignores calls with no ids). */
export async function markNotificationsRead(ids: Array<number | string> = []): Promise<void> {
  if (!ids.length) return;
  await fetch('/api/v1/notifications/read', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}
