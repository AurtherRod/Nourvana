export type PermissionResult = 'granted' | 'denied';

/** Requests read access to step data from the Health_Source (HealthKit / Health Connect). */
export interface StepPermissionRequester {
  requestStepPermission(): Promise<PermissionResult>;
}

/** Requests permission to send push notifications. */
export interface NotificationPermissionRequester {
  requestNotificationPermission(): Promise<PermissionResult>;
}

export interface PermissionsStepDeps {
  steps: StepPermissionRequester;
  notifications: NotificationPermissionRequester;
}

export interface PermissionsOutcome {
  steps: PermissionResult;
  notifications: PermissionResult;
  /** True when the explanation + open-settings control must be shown (Requirement 2.4). */
  showStepDeniedExplanation: boolean;
}

export const STEP_PERMISSION_EXPLANATION =
  'Nourvana Club needs read access to your step data from your health app so your steps count toward your daily score. ' +
  'Without it, you can still log steps by hand. You can enable it in your device settings.';

/** Requests both permissions (Requirements 2.2, 2.3). A failure in one request counts as denial. */
export async function requestOnboardingPermissions(deps: PermissionsStepDeps): Promise<PermissionsOutcome> {
  const safe = async (fn: () => Promise<PermissionResult>): Promise<PermissionResult> => {
    try {
      return await fn();
    } catch {
      return 'denied';
    }
  };
  const steps = await safe(() => deps.steps.requestStepPermission());
  const notifications = await safe(() => deps.notifications.requestNotificationPermission());
  return { steps, notifications, showStepDeniedExplanation: steps === 'denied' };
}
