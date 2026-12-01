import type { AuthResponse } from '@fitbro/shared';

export type AuthUser = AuthResponse['user'];

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

/** Persistence for session credentials. The RN implementation uses Keychain/Keystore. */
export interface SessionStorage {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

/** In-memory implementation, used by tests. */
export class MemorySessionStorage implements SessionStorage {
  private value: StoredSession | null = null;
  async load(): Promise<StoredSession | null> {
    return this.value ? { ...this.value } : null;
  }
  async save(session: StoredSession): Promise<void> {
    this.value = { ...session };
  }
  async clear(): Promise<void> {
    this.value = null;
  }
}

/** Minimal key-value contract matching expo-secure-store. */
export interface SecureKeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const ACCESS_KEY = 'fitbro.accessToken';
const REFRESH_KEY = 'fitbro.refreshToken';
const USER_KEY = 'fitbro.user';

/** Stores each secret under its own key (SecureStore values are size limited). */
export class SecureSessionStorage implements SessionStorage {
  constructor(private readonly store: SecureKeyValueStore) {}

  async load(): Promise<StoredSession | null> {
    const [accessToken, refreshToken, userJson] = await Promise.all([
      this.store.getItemAsync(ACCESS_KEY),
      this.store.getItemAsync(REFRESH_KEY),
      this.store.getItemAsync(USER_KEY),
    ]);
    if (!accessToken || !refreshToken || !userJson) return null;
    try {
      return { accessToken, refreshToken, user: JSON.parse(userJson) as AuthUser };
    } catch {
      return null;
    }
  }

  async save(session: StoredSession): Promise<void> {
    await Promise.all([
      this.store.setItemAsync(ACCESS_KEY, session.accessToken),
      this.store.setItemAsync(REFRESH_KEY, session.refreshToken),
      this.store.setItemAsync(USER_KEY, JSON.stringify(session.user)),
    ]);
  }

  async clear(): Promise<void> {
    await Promise.all([
      this.store.deleteItemAsync(ACCESS_KEY),
      this.store.deleteItemAsync(REFRESH_KEY),
      this.store.deleteItemAsync(USER_KEY),
    ]);
  }
}
