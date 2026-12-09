import { describe, expect, it } from 'vitest';
import { requestOnboardingPermissions } from './permissions';
describe('requestOnboardingPermissions (Requirements 2.2-2.4)', () => {
  const granted = async () => 'granted' as const;
  const denied = async () => 'denied' as const;
  it('reports both granted without explanation', async () => {
    const r = await requestOnboardingPermissions({
      steps: { requestStepPermission: granted },
      notifications: { requestNotificationPermission: granted },
    });
    expect(r).toEqual({ steps: 'granted', notifications: 'granted', showStepDeniedExplanation: false });
  });
  it('shows the explanation when step permission is denied, and still asks for notifications', async () => {
    const r = await requestOnboardingPermissions({
      steps: { requestStepPermission: denied },
      notifications: { requestNotificationPermission: granted },
    });
    expect(r).toEqual({ steps: 'denied', notifications: 'granted', showStepDeniedExplanation: true });
  });
  it('treats a throwing request as denial', async () => {
    const r = await requestOnboardingPermissions({
      steps: {
        requestStepPermission: async () => {
          throw new Error('x');
        },
      },
      notifications: { requestNotificationPermission: denied },
    });
    expect(r).toMatchObject({ steps: 'denied', notifications: 'denied', showStepDeniedExplanation: true });
  });
});
