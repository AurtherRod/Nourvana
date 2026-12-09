import { Platform } from 'react-native';
import { hasLocationAccess } from '../location/tracking';
import { getHealthAdapter } from '../sync/runtime';
import { hasUsageAccess, screenTimeSupported } from './native';

export interface AccessState {
  /** Step data can be read from the health store or pedometer. */
  steps: boolean;
  /** Screen time can be read. Always true on iOS, where apps cannot read it at all. */
  screenTime: boolean;
  /** Precise location all the time, so steps can be checked against real movement. */
  location: boolean;
}
export const accessComplete = (a: AccessState) => a.steps && a.screenTime && a.location;

/**
 * Data access the club requires. Missing access blocks the app: scores are built only from
 * data the phone measured, never from typed numbers.
 */
export async function checkAccess(): Promise<AccessState> {
  const adapter = await getHealthAdapter();
  const steps = adapter ? await adapter.hasPermission().catch(() => false) : false;
  const screenTime = Platform.OS === 'android' ? screenTimeSupported && hasUsageAccess() : true;
  const location = await hasLocationAccess();
  return { steps, screenTime, location };
}
