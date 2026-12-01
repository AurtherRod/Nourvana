import { describe, expect, it, vi } from 'vitest';
import { createAdminApi } from './api.js';

const user = { id: '3f2b8c1e-5d4a-4e6b-9a7c-1d2e3f4a5b6c', email: 'a@example.com', role: 'admin' };
const session = (token: string) => ({ accessToken: token, expiresIn: 900, user });
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('admin api client', () => {
  it('logs in with credentials included and no refresh token in the response', async () => {
    const fetchImpl = vi.fn(async () => jsonRes(session('t1')));
    const onSession = vi.fn();
    const api = createAdminApi({ baseUrl: 'http://x/admin', fetchImpl: fetchImpl as unknown as typeof fetch, onSession });
    await api.login({ email: 'a@example.com', password: 'pw', mfaCode: '123456' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/admin/auth/login');
    expect(init.credentials).toBe('include');
    expect(api.getAccessToken()).toBe('t1');
    expect(onSession).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 't1' }));
  });

  it('renews once for concurrent 401s and retries with the new token', async () => {
    let refreshCalls = 0;
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/login')) return jsonRes(session('old'));
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 5));
        return jsonRes(session('new'));
      }
      const auth = new Headers(init.headers).get('Authorization');
      return auth === 'Bearer new' ? jsonRes({ ok: true }) : jsonRes({}, 401);
    });
    const api = createAdminApi({ baseUrl: 'http://x/admin', fetchImpl: fetchImpl as unknown as typeof fetch, onSession: () => {} });
    await api.login({ email: 'a@example.com', password: 'pw' });
    const results = await Promise.all([api.request('/users'), api.request('/rewards'), api.request('/config')]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshCalls).toBe(1);
  });

  it('clears the session when refresh fails and on logout', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/login')) return jsonRes(session('t'));
      if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
      return jsonRes({ code: 'INVALID_REFRESH_TOKEN' }, 401);
    });
    const onSession = vi.fn();
    const api = createAdminApi({ baseUrl: 'http://x/admin', fetchImpl: fetchImpl as unknown as typeof fetch, onSession });
    await api.login({ email: 'a@example.com', password: 'pw' });
    await expect(api.request('/users')).rejects.toMatchObject({ code: 'INVALID_REFRESH_TOKEN' });
    expect(api.getAccessToken()).toBeNull();
    await api.login({ email: 'a@example.com', password: 'pw' });
    await api.logout();
    expect(api.getAccessToken()).toBeNull();
    expect(fetchImpl.mock.calls.some(([u]) => u.endsWith('/auth/logout'))).toBe(true);
  });
});
