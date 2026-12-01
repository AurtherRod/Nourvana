import {
  AdminLoginRequestSchema,
  AuthResponseSchema,
  type AdminLoginRequest,
  type Role,
} from '@fitbro/shared';

/** What the Admin_API returns for login/refresh: the refresh token is only in the HttpOnly cookie. */
export const AdminSessionSchema = AuthResponseSchema.omit({ refreshToken: true });

export interface AdminSession {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: Role };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AdminApiOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  /** Called when a session is obtained (login or refresh) or lost (refresh failure). */
  onSession: (session: AdminSession | null) => void;
}

async function toApiError(res: Response): Promise<ApiError> {
  let code = 'HTTP_ERROR';
  let message = `Request failed with status ${res.status}.`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string }; code?: string; message?: string };
    code = body.error?.code ?? body.code ?? code;
    message = body.error?.message ?? body.message ?? message;
  } catch {
    // Non-JSON error body; keep defaults.
  }
  return new ApiError(res.status, code, message);
}

/**
 * Admin_API client. The access token lives only in this closure (never storage); the refresh token
 * is an HttpOnly cookie sent via `credentials: 'include'`. Concurrent 401s share one refresh call.
 */
export function createAdminApi({ baseUrl, fetchImpl, onSession }: AdminApiOptions) {
  const doFetch: typeof fetch = (...args) => (fetchImpl ?? fetch)(...args);
  let accessToken: string | null = null;
  let refreshInFlight: Promise<AdminSession> | null = null;

  const post = (path: string, body?: unknown, token?: string | null): Promise<Response> =>
    doFetch(`${baseUrl}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const accept = (session: AdminSession | null): void => {
    accessToken = session?.accessToken ?? null;
    onSession(session);
  };

  const readSession = async (res: Response): Promise<AdminSession> => {
    if (!res.ok) throw await toApiError(res);
    return AdminSessionSchema.parse(await res.json());
  };

  /** Single-flight refresh using the cookie. Failure clears the session. */
  function refresh(): Promise<AdminSession> {
    refreshInFlight ??= (async () => {
      try {
        const session = await readSession(await post('/auth/refresh'));
        accept(session);
        return session;
      } catch (err) {
        accept(null);
        throw err;
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  async function login(input: AdminLoginRequest): Promise<AdminSession> {
    const body = AdminLoginRequestSchema.parse(input);
    const session = await readSession(await post('/auth/login', body));
    accept(session);
    return session;
  }

  async function logout(): Promise<void> {
    try {
      await post('/auth/logout');
    } finally {
      accept(null);
    }
  }

  /** Authenticated request; on 401 renews the token once and retries. Path is relative to baseUrl. */
  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    const send = (token: string | null): Promise<Response> => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return doFetch(`${baseUrl}${path}`, { ...init, headers, credentials: 'include' });
    };
    const res = await send(accessToken);
    if (res.status !== 401) return res;
    const session = await refresh();
    return send(session.accessToken);
  }

  async function json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await request(path, init);
    if (!res.ok) throw await toApiError(res);
    return (await res.json()) as T;
  }

  return { login, logout, refresh, request, json, getAccessToken: () => accessToken };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
