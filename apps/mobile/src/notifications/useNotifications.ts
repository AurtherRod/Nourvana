import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import type { ApiClient } from '../api/client';
import { routeForNotification } from './routing';
import {
  configureForegroundHandler,
  createPushTokenRegistrar,
  getExpoPushToken,
  setupAndroidChannel,
} from './runtime';

configureForegroundHandler();

/**
 * While signed in: registers the Expo push token (on sign-in, on app resume, and when the token
 * changes) and routes notification taps to the relevant screen.
 */
export function useNotifications(api: ApiClient, userId: string | null): void {
  const router = useRouter();
  const registrar = useMemo(
    () => createPushTokenRegistrar((body) => api.post('/devices', { body })),
    [api],
  );

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const registerCurrent = async () => {
      try {
        const token = await getExpoPushToken();
        if (token && !cancelled) await registrar.register(userId, token);
      } catch {
        // No token available (simulator, missing project id); retried on next resume.
      }
    };
    void setupAndroidChannel().then(registerCurrent);
    const tokenSub = Notifications.addPushTokenListener(() => void registerCurrent());
    const appSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void registerCurrent();
    });
    return () => {
      cancelled = true;
      tokenSub.remove();
      appSub.remove();
    };
  }, [userId, registrar]);

  useEffect(() => {
    if (!userId) return undefined;
    const open = (response: Notifications.NotificationResponse | null) => {
      const route = routeForNotification(response?.notification.request.content.data);
      if (route) router.push(route);
    };
    // Cold start from a notification tap.
    void Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [userId, router]);
}
