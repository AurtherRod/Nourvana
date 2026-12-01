import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { runWhileForeground, TodayStepsRefresher } from './refresh';
import type { HealthSourceAdapter } from './types';

/** Today's step count, refreshed every <=10s while the app is in the foreground. */
export function useTodaySteps(adapter: HealthSourceAdapter | null): number | null {
  const [steps, setSteps] = useState<number | null>(null);
  useEffect(() => {
    if (!adapter) return undefined;
    const refresher = new TodayStepsRefresher({ adapter, onSteps: setSteps });
    return runWhileForeground(refresher, AppState);
  }, [adapter]);
  return steps;
}
