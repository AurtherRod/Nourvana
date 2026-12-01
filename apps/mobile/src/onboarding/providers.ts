import type { StepPermissionRequester } from './permissions';

/**
 * Injection point: src/app/_layout.tsx calls `setStepPermissionRequester(...)` at app start with the
 * real Health_Source adapter's requestPermission. Until then, permission is reported as 'denied'.
 */
let stepRequester: StepPermissionRequester = {
  async requestStepPermission() {
    return 'denied';
  },
};

export function setStepPermissionRequester(requester: StepPermissionRequester): void {
  stepRequester = requester;
}

export function getStepPermissionRequester(): StepPermissionRequester {
  return { requestStepPermission: () => stepRequester.requestStepPermission() };
}
