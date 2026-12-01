/**
 * Integration tests for database constraints (Requirements 11.2, 11.3, 11.4, 11.5)
 * and append-only protection of transactions / audit_entries (6.1, 24.2).
 *
 * Runs against the PostgreSQL named by DATABASE_URL, inside a throwaway schema that is
 * created from apps/api/migrations and dropped afterwards. Skipped when DATABASE_URL is
 * unset or the database / psql is unreachable.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `ct_${randomBytes(6).toString('hex')}`;

interface PsqlResult {
  ok: boolean;
  out: string;
  err: string;
}

function psql(args: string[], schema?: string): PsqlResult {
  const r = spawnSync(
    'psql',
    [DATABASE_URL as string, '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', ...args],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        ...(schema ? { PGOPTIONS: `-c search_path=${schema},public` } : {}),
      },
    },
  );
  return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '') + (r.error?.message ?? '') };
}

/** Runs a SQL script in the test schema (one session, one implicit transaction per -c). */
const sql = (script: string): PsqlResult => psql(['-c', script], SCHEMA);

function available(): boolean {
  if (!DATABASE_URL) return false;
  return psql(['-c', 'SELECT 1']).ok;
}

const enabled = available();
const describeDb = enabled ? describe : describe.skip;

let n = 0;
const uid = (): string => {
  n += 1;
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
};

/** Inserts a user and returns its id. */
function user(email: string | null = `u${n + 1}@example.com`): string {
  const id = uid();
  const e = email === null ? 'NULL' : `'${email}'`;
  const r = sql(`INSERT INTO users (id, email) VALUES ('${id}', ${e})`);
  if (!r.ok) throw new Error(r.err);
  return id;
}

function expectRejected(r: PsqlResult, pattern: string | RegExp): void {
  expect(r.ok, `expected rejection, got success: ${r.out}`).toBe(false);
  expect(r.err).toMatch(pattern);
}

describeDb('database constraints', () => {
  beforeAll(() => {
    expect(psql(['-c', `CREATE SCHEMA ${SCHEMA}`]).ok).toBe(true);
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort();
    for (const f of files) {
      const r = psql(['--single-transaction', '-f', join(MIGRATIONS_DIR, f)], SCHEMA);
      if (!r.ok) throw new Error(`migration ${f} failed: ${r.err}`);
    }
  });

  afterAll(() => {
    psql(['-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`]);
  });

  describe('users (11.2, 11.3)', () => {
    it('rejects a duplicate email regardless of case', () => {
      user('Dup@Example.com');
      expectRejected(sql(`INSERT INTO users (email) VALUES ('dup@example.COM')`), /users_email_lower_key/);
    });

    it('allows several users with NULL email (deleted accounts)', () => {
      expect(sql(`INSERT INTO users (email) VALUES (NULL), (NULL)`).ok).toBe(true);
    });

    it('rejects invalid role and status values', () => {
      expectRejected(sql(`INSERT INTO users (email, role) VALUES ('r@x.com', 'root')`), /users_role_check/);
      expectRejected(sql(`INSERT INTO users (email, user_status) VALUES ('s@x.com', 'gone')`), /users_user_status_check/);
    });

    it('rejects display names of 0 or more than 50 characters', () => {
      expectRejected(sql(`INSERT INTO users (email, display_name) VALUES ('d0@x.com', '')`), /users_display_name_length/);
      expectRejected(
        sql(`INSERT INTO users (email, display_name) VALUES ('d51@x.com', repeat('a', 51))`),
        /users_display_name_length/,
      );
      expect(sql(`INSERT INTO users (email, display_name) VALUES ('d50@x.com', repeat('a', 50))`).ok).toBe(true);
    });
  });

  describe('wallets (11.3)', () => {
    it('rejects a negative balance', () => {
      const u = user();
      expectRejected(sql(`INSERT INTO wallets (user_id, balance) VALUES ('${u}', -1)`), /wallets_balance_non_negative/);
    });

    it('rejects an update that would make the balance negative', () => {
      const u = user();
      expect(sql(`INSERT INTO wallets (user_id, balance) VALUES ('${u}', 5)`).ok).toBe(true);
      expectRejected(sql(`UPDATE wallets SET balance = balance - 6 WHERE user_id = '${u}'`), /wallets_balance_non_negative/);
    });

    it('rejects a second wallet for the same user', () => {
      const u = user();
      expect(sql(`INSERT INTO wallets (user_id) VALUES ('${u}')`).ok).toBe(true);
      expectRejected(sql(`INSERT INTO wallets (user_id) VALUES ('${u}')`), /wallets_user_id_key/);
    });
  });

  describe('rewards (11.3)', () => {
    it('rejects negative stock', () => {
      expectRejected(
        sql(`INSERT INTO rewards (title, coin_price, stock) VALUES ('t', 10, -1)`),
        /rewards_stock_non_negative/,
      );
    });

    it('rejects zero and negative coin_price', () => {
      expectRejected(
        sql(`INSERT INTO rewards (title, coin_price, stock) VALUES ('t', 0, 1)`),
        /rewards_coin_price_positive/,
      );
      expectRejected(
        sql(`INSERT INTO rewards (title, coin_price, stock) VALUES ('t', -5, 1)`),
        /rewards_coin_price_positive/,
      );
    });

    it('accepts zero stock and a positive price', () => {
      expect(sql(`INSERT INTO rewards (title, coin_price, stock) VALUES ('ok', 1, 0)`).ok).toBe(true);
    });
  });

  describe('system_config', () => {
    it('is seeded with 1000 steps/Coin and 10 Coins/day', () => {
      const r = sql(`SELECT earning_rate || ',' || daily_cap FROM system_config`);
      expect(r.out.trim()).toBe('1000,10');
    });

    it('rejects a second row and out-of-range values', () => {
      expectRejected(sql(`INSERT INTO system_config (id) VALUES (2)`), /system_config_id_check/);
      expectRejected(sql(`UPDATE system_config SET earning_rate = 0`), /earning_rate/);
      expectRejected(sql(`UPDATE system_config SET daily_cap = -1`), /daily_cap/);
    });
  });

  describe('step_records (11.4)', () => {
    const insert = (u: string, device: string, start: string, end: string, extra = ''): PsqlResult =>
      sql(
        `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
         VALUES ('${u}', '${device}', '${start}', '${end}', 100, 'healthkit', 'accepted') ${extra}`,
      );

    it('rejects a duplicate (user_id, device_id, start_time, end_time)', () => {
      const u = user();
      expect(insert(u, 'd1', '2024-01-01T00:00:00Z', '2024-01-01T01:00:00Z').ok).toBe(true);
      expectRejected(insert(u, 'd1', '2024-01-01T00:00:00Z', '2024-01-01T01:00:00Z'), /step_records_interval_key/);
    });

    it('accepts the same interval for a different device or user', () => {
      const u = user();
      const u2 = user();
      expect(insert(u, 'd1', '2024-02-01T00:00:00Z', '2024-02-01T01:00:00Z').ok).toBe(true);
      expect(insert(u, 'd2', '2024-02-01T00:00:00Z', '2024-02-01T01:00:00Z').ok).toBe(true);
      expect(insert(u2, 'd1', '2024-02-01T00:00:00Z', '2024-02-01T01:00:00Z').ok).toBe(true);
    });

    it('rejects negative steps and unknown status', () => {
      const u = user();
      expectRejected(
        sql(`INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
             VALUES ('${u}', 'd', now(), now(), -1, 's', 'accepted')`),
        /step_records_steps_check/,
      );
      expectRejected(
        sql(`INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
             VALUES ('${u}', 'd', now(), now(), 1, 's', 'bogus')`),
        /step_records_status_check|step_records_reason_required/,
      );
    });

    it('requires a reason_code for rejected and flagged records', () => {
      const u = user();
      for (const status of ['rejected', 'flagged']) {
        expectRejected(
          sql(`INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
               VALUES ('${u}', 'd-${status}', now(), now(), 1, 's', '${status}')`),
          /step_records_reason_required/,
        );
      }
      expect(
        sql(`INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code)
             VALUES ('${u}', 'd-ok', now(), now(), 1, 's', 'rejected', 'RATE_LIMIT')`).ok,
      ).toBe(true);
    });
  });

  describe('suspensions', () => {
    it('allows only one non-lifted suspension per user', () => {
      const u = user();
      const ins = (status: string) =>
        sql(`INSERT INTO suspensions (user_id, status, source) VALUES ('${u}', '${status}', 'admin')`);
      expect(ins('lifted').ok).toBe(true);
      expect(ins('pending_review').ok).toBe(true);
      expectRejected(ins('confirmed'), /suspensions_one_active_per_user/);
      expect(ins('lifted').ok).toBe(true);
    });
  });

  describe('transactions (11.5, 6.1)', () => {
    const insert = (u: string, amount: number, type: string, key: string | null): PsqlResult =>
      sql(
        `INSERT INTO transactions (user_id, amount, type, idempotency_key)
         VALUES ('${u}', ${amount}, '${type}', ${key === null ? 'NULL' : `'${key}'`})`,
      );

    it('rejects a duplicate (user_id, idempotency_key)', () => {
      const u = user();
      expect(insert(u, 5, 'earn', 'k1').ok).toBe(true);
      expectRejected(insert(u, 5, 'earn', 'k1'), /transactions_user_idempotency_key/);
    });

    it('accepts the same key for another user and multiple NULL keys', () => {
      const a = user();
      const b = user();
      expect(insert(a, 5, 'earn', 'shared').ok).toBe(true);
      expect(insert(b, 5, 'earn', 'shared').ok).toBe(true);
      expect(insert(a, 1, 'earn', null).ok).toBe(true);
      expect(insert(a, 1, 'earn', null).ok).toBe(true);
    });

    it('rejects a zero amount, unknown type, and sign/type mismatches', () => {
      const u = user();
      expectRejected(insert(u, 0, 'adjustment', null), /transactions_amount_check/);
      expectRejected(insert(u, 1, 'gift', null), /transactions_type_check|transactions_sign_by_type/);
      expectRejected(insert(u, -1, 'earn', null), /transactions_sign_by_type/);
      expectRejected(insert(u, 1, 'redeem', null), /transactions_sign_by_type/);
      expectRejected(insert(u, -1, 'refund', null), /transactions_sign_by_type/);
      expect(insert(u, -3, 'adjustment', null).ok).toBe(true);
    });
  });

  describe('coin_awards', () => {
    it('allows one award per step record and ties transaction_id to coins', () => {
      const u = user();
      const sr = uid();
      expect(
        sql(`INSERT INTO step_records (id, user_id, device_id, start_time, end_time, steps, data_source, status)
             VALUES ('${sr}', '${u}', 'd', now(), now(), 1, 's', 'accepted')`).ok,
      ).toBe(true);
      const ins = (coins: number, tx: string | null) =>
        sql(`INSERT INTO coin_awards (step_record_id, transaction_id, user_id, award_day, coins)
             VALUES ('${sr}', ${tx ? `'${tx}'` : 'NULL'}, '${u}', current_date, ${coins})`);
      expectRejected(ins(1, null), /coin_awards_tx_matches_coins/);
      expectRejected(ins(-1, null), /coin_awards_coins_check|coin_awards_tx_matches_coins/);
      expect(ins(0, null).ok).toBe(true);
      expectRejected(ins(0, null), /coin_awards_step_record_key/);
    });
  });

  describe('redemptions (11.5)', () => {
    it('rejects a duplicate (user_id, idempotency_key) and non-positive prices', () => {
      const u = user();
      const reward = uid();
      expect(sql(`INSERT INTO rewards (id, title, coin_price, stock) VALUES ('${reward}', 't', 10, 5)`).ok).toBe(true);
      const ins = (key: string, price = 10, status = 'pending') =>
        sql(`INSERT INTO redemptions (user_id, reward_id, coin_price, idempotency_key, status)
             VALUES ('${u}', '${reward}', ${price}, '${key}', '${status}')`);
      expect(ins('r1').ok).toBe(true);
      expectRejected(ins('r1'), /redemptions_user_idempotency_key/);
      expectRejected(ins('r2', 0), /redemptions_coin_price_check/);
      expectRejected(ins('r3', 10, 'lost'), /redemptions_status_check/);
    });
  });

  describe('append-only protection (6.1, 24.2)', () => {
    let txId: string;
    let auditId: string;

    beforeAll(() => {
      const u = user();
      txId = uid();
      auditId = uid();
      expect(
        sql(`INSERT INTO transactions (id, user_id, amount, type) VALUES ('${txId}', '${u}', 5, 'earn')`).ok,
      ).toBe(true);
      expect(
        sql(`INSERT INTO audit_entries (id, admin_id, action_type) VALUES ('${auditId}', '${u}', 'test')`).ok,
      ).toBe(true);
    });

    const append = /append-only/;

    it.each([
      ['transactions', `UPDATE transactions SET amount = 6 WHERE id = '%ID%'`],
      ['transactions', `DELETE FROM transactions WHERE id = '%ID%'`],
      // transactions is FK-referenced; truncate its referencers too so the trigger (not the FK check) fires.
      ['transactions', `TRUNCATE transactions, coin_awards, redemptions`],
      ['audit_entries', `UPDATE audit_entries SET reason = 'x' WHERE id = '%ID%'`],
      ['audit_entries', `DELETE FROM audit_entries WHERE id = '%ID%'`],
      ['audit_entries', `TRUNCATE audit_entries`],
    ])('rejects on %s: %s', (table, stmt) => {
      const id = table === 'transactions' ? txId : auditId;
      const r = sql(stmt.replace('%ID%', id));
      expectRejected(r, append);
      expect(r.err).toMatch(/restrict_violation|not permitted/);
      // The row must still be intact.
      expect(sql(`SELECT count(*) FROM ${table} WHERE id = '${id}'`).out.trim()).toBe('1');
    });

    it('rejects an UPDATE/DELETE that matches many rows, and keeps data intact', () => {
      expectRejected(sql(`UPDATE transactions SET reason = 'x'`), append);
      expectRejected(sql(`DELETE FROM audit_entries`), append);
      expect(sql(`SELECT count(*) FROM audit_entries WHERE reason IS NOT NULL`).out.trim()).toBe('0');
    });

    it('rejects TRUNCATE ... CASCADE as well', () => {
      // CASCADE reaches coin_awards/redemptions; the trigger on transactions must still abort it.
      expectRejected(sql(`TRUNCATE transactions CASCADE`), append);
    });

    it('still allows INSERT (append)', () => {
      const u = user();
      expect(sql(`INSERT INTO transactions (user_id, amount, type) VALUES ('${u}', 1, 'earn')`).ok).toBe(true);
      expect(sql(`INSERT INTO audit_entries (admin_id, action_type) VALUES ('${u}', 'again')`).ok).toBe(true);
    });
  });
});
