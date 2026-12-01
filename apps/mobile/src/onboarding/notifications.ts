import * as Notifications from 'expo-notifications';
import type { NotificationPermissionRequester, PermissionResult } from './permissions';

export const expoNotificationPermission: NotificationPermissionRequester = {
  async requestNotificationPermission(): Promise<PermissionResult> {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) return 'granted';
    const res = await Notifications.requestPermissionsAsync();
    return res.granted ? 'granted' : 'denied';
  },
};
