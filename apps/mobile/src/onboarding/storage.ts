/** Per-account persistence of onboarding completion (Requirement 2.5). */
export interface OnboardingStorage {
  isCompleted(userId: string): Promise<boolean>;
  markCompleted(userId: string): Promise<void>;
}

/** In-memory implementation, used by tests. */
export class MemoryOnboardingStorage implements OnboardingStorage {
  private readonly done = new Set<string>();
  async isCompleted(userId: string): Promise<boolean> {
    return this.done.has(userId);
  }
  async markCompleted(userId: string): Promise<void> {
    this.done.add(userId);
  }
}

/** Minimal key-value contract matching expo-secure-store. */
export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

/** Stores one flag per user id, so completion never leaks between accounts on a device. */
export class KeyValueOnboardingStorage implements OnboardingStorage {
  constructor(private readonly store: KeyValueStore) {}

  // SecureStore keys allow only alphanumerics, '.', '-' and '_'.
  private key(userId: string): string {
    return `fitbro.onboarding.${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;
  }

  async isCompleted(userId: string): Promise<boolean> {
    try {
      return (await this.store.getItemAsync(this.key(userId))) === '1';
    } catch {
      return false;
    }
  }

  async markCompleted(userId: string): Promise<void> {
    await this.store.setItemAsync(this.key(userId), '1');
  }
}
