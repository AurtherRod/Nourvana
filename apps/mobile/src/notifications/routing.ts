/**
 * Maps a notification `data` payload (see apps/api/src/notifications/service.ts) to an in-app route.
 * Pure function so it can be unit tested without Expo.
 */
export type NotificationRoute = '/' | '/wallet' | '/marketplace' | '/profile';

export function routeForNotification(data: unknown): NotificationRoute | null {
  if (typeof data !== 'object' || data === null) return null;
  const type = (data as { type?: unknown }).type;
  switch (type) {
    case 'coins_earned':
      return '/wallet';
    case 'cap_reached':
    case 'daily_reminder':
      return '/';
    case 'redemption':
      return '/marketplace';
    case 'account':
      return '/profile';
    default:
      return null;
  }
}
