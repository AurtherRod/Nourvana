import {
  AuthResponseSchema,
  type AuthResponse,
  type LoginRequest,
  type RegisterRequest,
} from '@fitbro/shared';
import { ApiError } from '../api/errors.js';
import { httpRequest, type FetchLike } from '../api/http.js';
import type { AuthUser, SessionStorage, StoredSession } from './storage.js';

export type AuthState =
  | { status: 'loading'; user: null }
  | { status: 'signedOut'; user: null }
  | { status: 'signedIn'; user: AuthUser };

export interface AuthSessionOptions {
  baseUrl: string;
  storage: SessionStorage;
  fetchImpl: FetchLike;
}

/**
 * Owns the token lifecycle: login/register, rotation-aware refresh (single flight),
 * and logout. No React Native imports, so it is unit-testable under Vitest.
 */
export class AuthSession {
  private state: AuthState = { status: 'loading', user: null };
  private current: StoredSession | null = null;
  private refreshInFlight: Promise<string | null> | null = null;
  private readonly listeners = new Set<(state: AuthState) => void>();

  constructor(private readonly opts: AuthSessionOptions) {}

  getState(): AuthState {
    return this.state;
  }

  subscribe(listener: (state: AuthState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Loads persisted credentials. Call once at app start. */
  async restore(): Promise<void> {
    let stored: StoredSession | null = null;
    try {
      stored = await this.opts.storage.load();
    } catch {
      stored = null;
    }
    this.current = stored;
    this.setState(stored ? { status: 'signedIn', user: stored.user } : { status: 'signedOut', user: null });
  }

  getAccessToken(): string | null {
    return this.current?.accessToken ?? null;
  }

  async login(input: LoginRequest): Promise<AuthUser> {
    return this.authenticate('/auth/login', input);
  }

  async register(input: RegisterRequest): Promise<AuthUser> {
    return this.authenticate('/auth/register', input);
  }

  /**
   * Exchanges the refresh token for a rotated pair. Concurrent callers share one request,
   * so a rotated (single-use) refresh token is never presented twice.
   * Resolves to the new access token, or null if the session ended (refresh rejected).
   * Rejects with a network ApiError if the server is unreachable (session is kept).
   */
  refresh(): Promise<string | null> {
    this.refreshInFlight ??= this.doRefresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  /** Revokes the refresh token server-side (best effort) and always clears local credentials. */
  async logout(): Promise<void> {
    const refreshToken = this.current?.refreshToken;
    this.current = null;
    this.setState({ status: 'signedOut', user: null });
    try {
      await this.opts.storage.clear();
    } finally {
      if (refreshToken) {
        try {
          await httpRequest({
            baseUrl: this.opts.baseUrl,
            fetchImpl: this.opts.fetchImpl,
            method: 'POST',
            path: '/auth/logout',
            body: { refreshToken },
          });
        } catch {
          // Local sign-out already happened; the token will expire server-side.
        }
      }
    }
  }

  /** Ends the session locally without calling the server (e.g. refresh was rejected). */
  async expire(): Promise<void> {
    this.current = null;
    this.setState({ status: 'signedOut', user: null });
    await this.opts.storage.clear().catch(() => undefined);
  }

  private async authenticate(path: string, body: LoginRequest | RegisterRequest): Promise<AuthUser> {
    const res = await httpRequest<AuthResponse>({
      baseUrl: this.opts.baseUrl,
      fetchImpl: this.opts.fetchImpl,
      method: 'POST',
      path,
      body,
      responseSchema: AuthResponseSchema,
    });
    await this.adopt(res);
    return res.user;
  }

  private async adopt(res: AuthResponse): Promise<void> {
    const session: StoredSession = {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      user: res.user,
    };
    this.current = session;
    await this.opts.storage.save(session);
    this.setState({ status: 'signedIn', user: res.user });
  }

  private async doRefresh(): Promise<string | null> {
    const used = this.current;
    if (!used) return null;
    try {
      const res = await httpRequest<AuthResponse>({
        baseUrl: this.opts.baseUrl,
        fetchImpl: this.opts.fetchImpl,
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: used.refreshToken },
        responseSchema: AuthResponseSchema,
      });
      // Logged out while the request was in flight: do not resurrect the session.
      if (this.current !== used) return null;
      await this.adopt(res);
      return res.accessToken;
    } catch (error) {
      if (error instanceof ApiError && !error.isNetworkError && error.status >= 400 && error.status < 500) {
        if (this.current === used) await this.expire();
        return null;
      }
      throw error;
    }
  }

  private setState(next: AuthState): void {
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }
}
