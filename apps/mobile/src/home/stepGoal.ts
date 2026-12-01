import AsyncStorage from '@react-native-async-storage/async-storage';

const GOAL_KEY = 'fitbro.stepGoal';
const CELEBRATED_KEY = 'fitbro.goalCelebratedOn';

export const DEFAULT_STEP_GOAL = 8000;
export const MIN_STEP_GOAL = 2000;
export const MAX_STEP_GOAL = 30000;
export const GOAL_STEP = 500;

/** Selectable targets for the wheel: 2,000 to 30,000 in steps of 500. */
export const GOAL_OPTIONS: number[] = Array.from(
  { length: (MAX_STEP_GOAL - MIN_STEP_GOAL) / GOAL_STEP + 1 },
  (_, i) => MIN_STEP_GOAL + i * GOAL_STEP,
);

export function clampGoal(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_STEP_GOAL;
  return Math.min(MAX_STEP_GOAL, Math.max(MIN_STEP_GOAL, Math.round(n / GOAL_STEP) * GOAL_STEP));
}

export async function loadStepGoal(): Promise<number> {
  try {
    const v = await AsyncStorage.getItem(GOAL_KEY);
    return v ? clampGoal(Number(v)) : DEFAULT_STEP_GOAL;
  } catch {
    return DEFAULT_STEP_GOAL;
  }
}

export async function saveStepGoal(goal: number): Promise<void> {
  await AsyncStorage.setItem(GOAL_KEY, String(clampGoal(goal))).catch(() => undefined);
}

/** Local calendar date, so the celebration resets at the user's midnight. */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export async function hasCelebratedToday(now: Date): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(CELEBRATED_KEY)) === localDateKey(now);
  } catch {
    return false;
  }
}

export async function markCelebratedToday(now: Date): Promise<void> {
  await AsyncStorage.setItem(CELEBRATED_KEY, localDateKey(now)).catch(() => undefined);
}
