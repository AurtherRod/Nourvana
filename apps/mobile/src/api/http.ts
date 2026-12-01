import type { ZodType } from 'zod';
import { ApiError, parseErrorBody } from './errors.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpRequest<T> {
  baseUrl: string;
  fetchImpl: FetchLike;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** Bearer access token, when the call is authenticated. */
  accessToken?: string | null;
  headers?: Record<string, string>;
  /** Shared schema used to validate the success body. Omit for empty (204) responses. */
  responseSchema?: ZodType<T>;
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Low-level JSON request: maps errors to ApiError and validates the response with a shared schema. */
export async function httpRequest<T = void>(req: HttpRequest<T>): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...req.headers };
  if (req.body !== undefined) headers['Content-Type'] = 'application/json';
  if (req.accessToken) headers.Authorization = `Bearer ${req.accessToken}`;

  let res: Response;
  try {
    res = await req.fetchImpl(joinUrl(req.baseUrl, req.path), {
      method: req.method,
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server');
  }

  const text = await res.text();
  let json: unknown;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }

  if (!res.ok) throw parseErrorBody(res.status, json);
  if (!req.responseSchema) return undefined as T;

  const parsed = req.responseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(res.status, 'invalid_response', 'Unexpected response from the server');
  }
  return parsed.data;
}
