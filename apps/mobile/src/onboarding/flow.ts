import { ONBOARDING_PAGES } from './content';
import type { OnboardingStorage } from './storage';

/** Step index: 0..pages-1 are intro pages; `pages` is the permissions step. */
export function permissionsStepIndex(): number {
  return ONBOARDING_PAGES.length;
}

export function nextStep(current: number): number {
  return Math.min(current + 1, permissionsStepIndex());
}

export function isPermissionsStep(step: number): boolean {
  return step >= permissionsStepIndex();
}

/** Whether to show onboarding for the signed-in account. Storage failure => show it. */
export async function shouldShowOnboarding(storage: OnboardingStorage, userId: string): Promise<boolean> {
  try {
    return !(await storage.isCompleted(userId));
  } catch {
    return true;
  }
}

/** Persists completion for this account only (Requirement 2.5). */
export async function completeOnboarding(storage: OnboardingStorage, userId: string): Promise<void> {
  await storage.markCompleted(userId);
}
