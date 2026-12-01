import type { AdminApi } from '../auth/api.js';

/** Sends a JSON mutation (POST/PATCH/PUT) through the authenticated Admin_API client. */
export function sendJson<T>(
  api: AdminApi,
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  body?: unknown,
): Promise<T> {
  return api.json<T>(path, {
    method,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'Request failed.');
