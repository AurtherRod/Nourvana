import { requireOptionalNativeModule } from 'expo-modules-core';

interface NourvanaUsageNative {
  hasUsageAccess(): boolean;
  openUsageAccessSettings(): void;
  getScreenTimeMs(startMs: number, endMs: number): Promise<number>;
}

/** Null on iOS and on builds without the native module. */
export const NourvanaUsage = requireOptionalNativeModule<NourvanaUsageNative>('NourvanaUsage');
