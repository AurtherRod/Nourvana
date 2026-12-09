import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Linking, Platform } from 'react-native';
import { withTimeout } from '../setup/locate';
import type { ApiClient } from '../api/client';
import { getDeviceId } from '../health/native/device';
import { getBackgroundApi } from '../sync/runtime';
import { FixQueue, type Fix } from './queue';

export const LOCATION_TASK = 'nourvana.walk-verification';
export const fixQueue = new FixQueue(AsyncStorage);

const toFix = (l: Location.LocationObject): Fix => ({
  t: new Date(l.timestamp).toISOString(),
  lat: l.coords.latitude,
  lon: l.coords.longitude,
  accuracy: l.coords.accuracy ?? 9999,
  mocked: l.mocked === true,
});

/** Uploads queued fixes. Fixes stay queued if the upload fails. */
export async function uploadFixes(api: ApiClient): Promise<number> {
  try {
    const deviceId = await getDeviceId();
    return await fixQueue.flush(async (samples) => {
      await api.post('/me/locations', { body: { deviceId, samples } });
    });
  } catch {
    return 0;
  }
}

// Must be defined at module scope so it exists when the OS wakes the app with new locations.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  await fixQueue.add(data.locations.map(toFix));
  const api = getBackgroundApi();
  if (api) await uploadFixes(api);
});

/** Precise, all-the-time location: required so steps can be verified even when the app is closed. */
export async function hasLocationAccess(): Promise<boolean> {
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    if (!fg.granted) return false;
    if (Platform.OS === 'android' && fg.android?.accuracy !== 'fine') return false;
    // "All the time" (Android) / "Always" (iOS) is reported by the background permission.
    return (await Location.getBackgroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** True when precise "while using" access is granted (the first half of what we need). */
export async function hasForegroundPreciseAccess(): Promise<boolean> {
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    return fg.granted && (Platform.OS !== 'android' || fg.android?.accuracy === 'fine');
  } catch {
    return false;
  }
}

/**
 * Asks for precise "while using" first, then "all the time" (the OS requires this order).
 * Android 11+ has no pop-up for "all the time": the member must pick it in the app's location
 * settings, and the request call can hang without showing anything. Every call is time-limited,
 * and on Android the app's settings page is opened when background access is still missing.
 * Returns true only when both are granted; the caller re-checks when the app returns.
 */
export async function requestLocationAccess(): Promise<boolean> {
  try {
    if (!(await hasForegroundPreciseAccess())) {
      await withTimeout(Location.requestForegroundPermissionsAsync(), 60_000);
      if (!(await hasForegroundPreciseAccess())) return false;
    }
    if (await hasLocationAccess()) return true;
    if (Platform.OS === 'android') {
      await Linking.openSettings();
      return false;
    }
    await withTimeout(Location.requestBackgroundPermissionsAsync(), 60_000);
    return await hasLocationAccess();
  } catch {
    return false;
  }
}

/**
 * Starts background walk tracking. A fix is recorded every 20 m of movement, so a phone lying
 * still costs little. Android shows the required ongoing notification while tracking runs.
 */
export async function startWalkTracking(): Promise<boolean> {
  try {
    if (!(await hasLocationAccess())) return false;
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) return true;
    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      distanceInterval: 20,
      timeInterval: 30_000,
      deferredUpdatesInterval: 60_000,
      activityType: Location.LocationActivityType.Fitness,
      pausesUpdatesAutomatically: true,
      showsBackgroundLocationIndicator: false,
      foregroundService: {
        notificationTitle: 'Verifying your walks',
        notificationBody: 'Nourvana Club checks your steps were really walked. Location stays private.',
        notificationColor: '#3D405B',
        killServiceOnDestroy: false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function stopWalkTracking(): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    // Not running.
  }
}
