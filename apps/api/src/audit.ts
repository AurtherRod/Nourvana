import { withTransaction, type Db, type Queryable } from './db.js';
export interface AuditInput {
  adminId?: string | null;
  actionType: string;
  targetType?: string | null;
  targetId?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
}
/** Keys whose values are never written to the Audit_Log (24.5). */
const SECRET_KEY = /pass(word)?|hash|token|secret|mfa|totp|authorization|cookie|credential|api[_-]?key/i;
/** `mfaEnabled`-style booleans are not secrets, but anything else matching is dropped. */
const SAFE_KEYS = new Set(['mfaEnabled', 'mfa_enabled', 'hasDeviceToken']);
/** Returns a deep copy of `value` with secret-bearing keys removed. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k) && !SAFE_KEYS.has(k)) continue;
      out[k] = redactSecrets(v);
    }
    return out;
  }
  return value;
}
const serialize = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(redactSecrets(v)));
/**
 * Appends an Audit_Entry on `q`. Pass the action's transaction client so the entry commits or
 * rolls back with the action; a failure here throws and aborts the action (24.4). Secrets are
 * stripped from before/after values (24.5).
 */
export async function recordAudit(q: Queryable, e: AuditInput): Promise<void> {
  await q.query(
    `INSERT INTO audit_entries (admin_id, action_type, target_type, target_id, reason, before_value, after_value, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      e.adminId ?? null,
      e.actionType,
      e.targetType ?? null,
      e.targetId ?? null,
      e.reason ?? null,
      serialize(e.before),
      serialize(e.after),
      e.requestId ?? null,
    ],
  );
}
/**
 * Runs an admin action and its Audit_Entry in one DB transaction (24.1, 24.4). `fn` receives the
 * transaction and an `audit` writer bound to it. Any failure, including the audit write, rolls
 * back the whole action and propagates as an unhandled error, which the global handler maps to 500.
 */
export function withAudit<T>(
  db: Pick<Db, 'connect'>,
  fn: (tx: Queryable, audit: (entry: AuditInput) => Promise<void>) => Promise<T>,
): Promise<T> {
  return withTransaction(db, (tx) => fn(tx, (entry) => recordAudit(tx, entry)));
}
