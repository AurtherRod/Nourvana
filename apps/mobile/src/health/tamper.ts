import type { TamperDetector } from './types';

/** Raw environment signals; each is supplied by a native wrapper (see native/device.ts). */
export interface TamperSignals {
  isRootedOrJailbroken(): Promise<boolean>;
  hasMockLocation(): Promise<boolean>;
  isEmulator(): Promise<boolean>;
}

/**
 * Builds the tamper indicator function (Requirement 4.8). A signal that throws counts as
 * "not detected" so a failing probe never blocks step tracking.
 */
export function createTamperDetector(signals: TamperSignals): TamperDetector {
  const safe = async (probe: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await probe();
    } catch {
      return false;
    }
  };
  return async () => {
    const results = await Promise.all([
      safe(signals.isRootedOrJailbroken),
      safe(signals.hasMockLocation),
      safe(signals.isEmulator),
    ]);
    return results.some(Boolean);
  };
}
