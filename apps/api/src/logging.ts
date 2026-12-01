export interface LogEntry {
  level: 'info' | 'error';
  msg: string;
  [key: string]: unknown;
}

export type LogSink = (entry: LogEntry) => void;

export const stdoutSink: LogSink = (entry) => {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
};

/**
 * Only these fields are ever written for a request. Bodies, query strings,
 * headers, and raw URLs are deliberately excluded so secrets and health
 * values (steps, tokens, passwords) cannot reach the logs.
 */
export interface RequestLog {
  requestId: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
}
