import type { DataSource } from '@fitbro/shared';
import type { HealthSourceAdapter } from './types';

export type SupportedPlatform = 'ios' | 'android';

export interface SelectionInput {
  platform: string;
  healthConnectAvailable: boolean;
}

/**
 * Pure platform selection (Requirements 3.1-3.3).
 * iOS -> HealthKit; Android -> Health Connect when available, else pedometer.
 * Returns null on unsupported platforms.
 */
export function selectDataSource({ platform, healthConnectAvailable }: SelectionInput): DataSource | null {
  if (platform === 'ios') return 'healthkit';
  if (platform === 'android') return healthConnectAvailable ? 'health_connect' : 'pedometer';
  return null;
}

export type AdapterFactories = Record<DataSource, () => HealthSourceAdapter>;

/** Picks and builds the adapter for the platform. Factories are injected for testability. */
export function selectAdapter(input: SelectionInput, factories: AdapterFactories): HealthSourceAdapter | null {
  const source = selectDataSource(input);
  return source ? factories[source]() : null;
}
