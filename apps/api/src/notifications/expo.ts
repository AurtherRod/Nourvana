export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export interface PushMessage {
  /** Expo push token. */
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

/** Outcome of one push attempt. `invalid_token` means the provider reports the Device_Token as dead (9.7). */
export type PushResult = { status: 'ok' } | { status: 'invalid_token' } | { status: 'error'; message: string };

export interface PushHttpResponse {
  status: number;
  json(): Promise<unknown>;
}

/** Injectable HTTP client; the default wraps global fetch. */
export type PushHttpClient = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<PushHttpResponse>;

export const fetchHttpClient: PushHttpClient = (url, init) => fetch(url, init);

export interface PushClient {
  send(message: PushMessage): Promise<PushResult>;
}

/** Thin wrapper over the Expo push API. Never throws: failures become `error` results. */
export class ExpoPushClient implements PushClient {
  constructor(
    private readonly http: PushHttpClient = fetchHttpClient,
    private readonly accessToken?: string,
    private readonly url: string = EXPO_PUSH_URL,
  ) {}

  async send(message: PushMessage): Promise<PushResult> {
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
      if (this.accessToken) headers.authorization = `Bearer ${this.accessToken}`;
      const res = await this.http(this.url, { method: 'POST', headers, body: JSON.stringify([message]) });
      let payload: unknown;
      try {
        payload = await res.json();
      } catch {
        payload = undefined;
      }
      const ticket = firstTicket(payload);
      if (ticket?.status === 'ok') return { status: 'ok' };
      if (ticket?.status === 'error') {
        if (ticket.details?.error === 'DeviceNotRegistered') return { status: 'invalid_token' };
        return { status: 'error', message: ticket.message ?? 'Push provider reported an error.' };
      }
      return { status: 'error', message: `Unexpected push provider response (HTTP ${res.status}).` };
    } catch (err) {
      return { status: 'error', message: err instanceof Error ? err.message : 'Push request failed.' };
    }
  }
}

interface Ticket {
  status?: string;
  message?: string;
  details?: { error?: string };
}

function firstTicket(payload: unknown): Ticket | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const data = (payload as { data?: unknown }).data;
  const first: unknown = Array.isArray(data) ? data[0] : data;
  return typeof first === 'object' && first !== null ? (first as Ticket) : undefined;
}
