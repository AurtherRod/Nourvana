import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { asyncKeyValueStorage } from '../sync/asyncStorage';
import { PushTokenRegistrar } from './registration';

/** Show alerts while the app is in the foreground (9.2, 9.4). */
export function configureForegroundHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export async function setupAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: 'Nourvana Club',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

function easProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Returns the Expo push token, or null when permission is not granted or no token is available. */
export async function getExpoPushToken(): Promise<string | null> {
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return null;
  const projectId = easProjectId();
  const res = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
  return res.data || null;
}

export function createPushTokenRegistrar(send: ConstructorParameters<typeof PushTokenRegistrar>[0]['send']): PushTokenRegistrar {
  return new PushTokenRegistrar({
    send,
    storage: asyncKeyValueStorage,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
  });
}
