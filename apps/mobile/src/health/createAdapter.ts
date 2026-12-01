import { Platform } from 'react-native';
import { FallbackAdapter } from './FallbackAdapter';
import { HealthConnectAdapter } from './HealthConnectAdapter';
import { HealthKitAdapter } from './HealthKitAdapter';
import { PedometerAdapter } from './PedometerAdapter';
import { detectTamper, getDeviceId } from './native/device';
import { healthConnectClient, isHealthConnectAvailable } from './native/healthConnect';
import { healthKitClient } from './native/healthkit';
import { pedometerClient } from './native/pedometer';
import { pedometerStore } from './native/pedometerStore';
import { selectAdapter } from './selection';
import type { HealthSourceAdapter } from './types';

/** Builds the adapter for the current device (Requirements 3.1-3.3). */
export async function createHealthAdapter(): Promise<HealthSourceAdapter | null> {
  const deps = { getDeviceId, detectTamper };
  return selectAdapter(
    {
      platform: Platform.OS,
      healthConnectAvailable: Platform.OS === 'android' ? await isHealthConnectAvailable() : false,
    },
    {
      healthkit: () => new HealthKitAdapter(healthKitClient, deps),
      health_connect: () =>
        new FallbackAdapter(
          new HealthConnectAdapter(healthConnectClient, deps),
          new PedometerAdapter(pedometerClient, deps, pedometerStore),
        ),
      pedometer: () => new PedometerAdapter(pedometerClient, deps, pedometerStore),
    },
  );
}
