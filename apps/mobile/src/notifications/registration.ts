import type { RegisterDeviceTokenRequest } from '@fitbro/shared';
import type { KeyValueStorage } from '../sync/storage';

export type DevicePlatform = RegisterDeviceTokenRequest['platform'];

export interface PushTokenRegistrarDeps {
  /** Sends the token to the Backend_API (POST /devices). Rejects on failure. */
  send(request: RegisterDeviceTokenRequest): Promise<void>;
  storage: KeyValueStorage;
  platform: DevicePlatform;
  /** Maximum attempts per registration call. Default 3. */
  maxAttempts?: number;
  /** Delay between attempts; injectable so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Base backoff in ms (doubles per attempt). Default 1000. */
  baseDelayMs?: number;
}

export const LAST_REGISTERED_KEY = 'push.lastRegistered';

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Registers a Device_Token for a user at most once per (user, token) pair.
 *
 * The server assigns a token to the most recent registrant, so the persisted marker holds only the
 * last (user, token) pair: when another account registers the same device, the first account
 * registers again on its next sign-in.
 */
export class PushTokenRegistrar {
  private readonly inFlight = new Map<string, Promise<boolean>>();

  constructor(private readonly deps: PushTokenRegistrarDeps) {}

  /** Resolves true when the token is registered for the user (now or earlier), false after retries fail. */
  register(userId: string, token: string): Promise<boolean> {
    const key = `${userId}:${token}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const run = this.registerOnce(key, token).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, run);
    return run;
  }

  /** Forget the marker, e.g. after sign-out, so the next sign-in registers again. */
  async reset(): Promise<void> {
    await this.deps.storage.removeItem(LAST_REGISTERED_KEY);
  }

  private async registerOnce(key: string, token: string): Promise<boolean> {
    if ((await this.deps.storage.getItem(LAST_REGISTERED_KEY)) === key) return true;
    const attempts = Math.max(1, this.deps.maxAttempts ?? 3);
    const sleep = this.deps.sleep ?? defaultSleep;
    const base = this.deps.baseDelayMs ?? 1000;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await this.deps.send({ token, platform: this.deps.platform });
        await this.deps.storage.setItem(LAST_REGISTERED_KEY, key);
        return true;
      } catch {
        if (attempt < attempts) await sleep(base * 2 ** (attempt - 1));
      }
    }
    return false;
  }
}
