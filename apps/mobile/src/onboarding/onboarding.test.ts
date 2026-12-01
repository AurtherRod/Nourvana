import { describe, expect, it } from 'vitest';
import { ONBOARDING_PAGES } from './content';
import { completeOnboarding, isPermissionsStep, nextStep, permissionsStepIndex, shouldShowOnboarding } from './flow';
import { requestOnboardingPermissions } from './permissions';
import { KeyValueOnboardingStorage, MemoryOnboardingStorage, type KeyValueStore, type OnboardingStorage } from './storage';

describe('onboarding persistence (Requirement 2.5)', () => {
  it('shows onboarding until completed, per account', async () => {
    const storage = new MemoryOnboardingStorage();
    expect(await shouldShowOnboarding(storage, 'u1')).toBe(true);
    await completeOnboarding(storage, 'u1');
    expect(await shouldShowOnboarding(storage, 'u1')).toBe(false);
    expect(await shouldShowOnboarding(storage, 'u2')).toBe(true);
  });

  it('shows onboarding when storage read fails', async () => {
    const broken: OnboardingStorage = {
      isCompleted: async () => {
        throw new Error('fail');
      },
      markCompleted: async () => {},
    };
    expect(await shouldShowOnboarding(broken, 'u1')).toBe(true);
  });

  it('KeyValueOnboardingStorage uses a sanitized per-user key', async () => {
    const data = new Map<string, string>();
    const store: KeyValueStore = {
      getItemAsync: async (k) => data.get(k) ?? null,
      setItemAsync: async (k, v) => {
        data.set(k, v);
      },
    };
    const s = new KeyValueOnboardingStorage(store);
    await s.markCompleted('a@b/c');
    expect([...data.keys()]).toEqual(['fitbro.onboarding.a_b_c']);
    expect(await s.isCompleted('a@b/c')).toBe(true);
    expect(await s.isCompleted('other')).toBe(false);
  });

  it('KeyValueOnboardingStorage treats a read failure as not completed', async () => {
    const s = new KeyValueOnboardingStorage({
      getItemAsync: async () => {
        throw new Error('x');
      },
      setItemAsync: async () => {},
    });
    expect(await s.isCompleted('u')).toBe(false);
  });
});

describe('onboarding flow', () => {
  it('advances through intro pages to the permissions step and stops there', () => {
    const last = permissionsStepIndex();
    expect(last).toBe(ONBOARDING_PAGES.length);
    expect(isPermissionsStep(last - 1)).toBe(false);
    expect(nextStep(last - 1)).toBe(last);
    expect(nextStep(last)).toBe(last);
    expect(isPermissionsStep(last)).toBe(true);
  });
});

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
