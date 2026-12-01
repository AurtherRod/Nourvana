import type { ZodType } from 'zod';
import type { AuthSession } from '../auth/session.js';
import { ApiError } from './errors.js';
import { httpRequest, type FetchLike } from './http.js';

export interface RequestOptions<T> {
  body?: unknown;
  /** Shared zod schema for the success body; omit for empty responses. */
  schema?: ZodType<T>;
  /** Defaults to true. Set false for public endpoints. */
  auth?: boolean;
}

export interface ApiClientOptions {
  baseUrl: string;
  session: AuthSession;
  fetchImpl: FetchLike;
}

/**
 * Authenticated JSON client. On a 401 it refreshes tokens once (single flight, shared with
 * every other in-flight request) and retries the original request with the new access token.
 */
export class ApiClient {
  constructor(private readonly opts: ApiClientOptions) {}

  get<T = void>(path: string, options?: Omit<RequestOptions<T>, 'body'>): Promise<T> {
    return this.request<T>('GET', path, options);
  }
  post<T = void>(path: string, options?: RequestOptions<T>): Promise<T> {
    return this.request<T>('POST', path, options);
  }
  put<T = void>(path: string, options?: RequestOptions<T>): Promise<T> {
    return this.request<T>('PUT', path, options);
  }
  patch<T = void>(path: string, options?: RequestOptions<T>): Promise<T> {
    return this.request<T>('PATCH', path, options);
  }
  delete<T = void>(path: string, options?: RequestOptions<T>): Promise<T> {
    return this.request<T>('DELETE', path, options);
  }

  async request<T = void>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: RequestOptions<T> = {},
  ): Promise<T> {
    const useAuth = options.auth !== false;
    const send = (accessToken: string | null) =>
      httpRequest<T>({
        baseUrl: this.opts.baseUrl,
        fetchImpl: this.opts.fetchImpl,
        method,
        path,
        body: options.body,
        accessToken,
        responseSchema: options.schema,
      });

    if (!useAuth) return send(null);

    const sentWith = this.opts.session.getAccessToken();
    try {
      return await send(sentWith);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      // Another request may already have rotated the token while this one was in flight.
      const latest = this.opts.session.getAccessToken();
      const token = latest && latest !== sentWith ? latest : await this.opts.session.refresh();
      if (!token) throw error;
      return send(token);
    }
  }
}
