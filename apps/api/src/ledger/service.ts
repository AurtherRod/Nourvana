import type { Transaction, TransactionType } from '@fitbro/shared';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';

export interface LedgerEntryInput {
  userId: string;
  /** Signed, non-zero integer Coin amount. Sign must match `type` (see transactions_sign_by_type). */
  amount: number;
  type: TransactionType;
  reference?: string | null;
  reason?: string | null;
  createdBy?: string | null;
  idempotencyKey?: string | null;
}

export interface LedgerResult {
  transaction: Transaction;
  /** Wallet balance after this entry (unchanged when `duplicate`). */
  balance: number;
  /** True when an entry with the same (user, idempotencyKey) already existed; nothing was written. */
  duplicate: boolean;
}

interface TransactionRow {
  id: string;
  amount: number;
  type: TransactionType;
  reference: string | null;
  created_at: Date;
}

export const toTransaction = (r: TransactionRow): Transaction => ({
  id: r.id,
  amount: r.amount,
  type: r.type,
  reference: r.reference,
  createdAt: r.created_at.toISOString(),
});

function assertValidEntry({ amount, type }: LedgerEntryInput): void {
  const signOk =
    type === 'adjustment' ||
    ((type === 'earn' || type === 'refund') && amount > 0) ||
    (type === 'redeem' && amount < 0);
  if (!Number.isSafeInteger(amount) || amount === 0 || !signOk) {
    throw new AppError(400, 'INVALID_TRANSACTION', 'Transaction amount is invalid for its type.');
  }
}

/**
 * Appends one Transaction and updates the Wallet balance (Requirements 6.1, 6.2, 6.3, 6.6, 6.7).
 *
 * Runs on the supplied client/transaction so Coin_Engine, marketplace and admin adjustments can
 * compose it into their own DB transaction; the caller owns BEGIN/COMMIT. The Wallet row is locked
 * with SELECT ... FOR UPDATE, so concurrent entries for one user serialize. If the entry would take
 * the balance below 0 it throws 409 INSUFFICIENT_BALANCE before writing anything, so the Wallet and
 * Ledger are unchanged. Ledger rows are only ever inserted; there is no update or delete path.
 */
export async function appendTransaction(tx: Queryable, input: LedgerEntryInput): Promise<LedgerResult> {
  assertValidEntry(input);
  const wallet = await tx.query<{ balance: number }>(
    `SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`,
    [input.userId],
  );
  const current = wallet.rows[0];
  if (!current) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');

  // Checked after taking the lock so concurrent retries with one key resolve to a single entry.
  if (input.idempotencyKey) {
    const existing = await tx.query<TransactionRow>(
      `SELECT id, amount, type, reference, created_at FROM transactions
       WHERE user_id = $1 AND idempotency_key = $2`,
      [input.userId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      return { transaction: toTransaction(existing.rows[0]), balance: current.balance, duplicate: true };
    }
  }

  const next = current.balance + input.amount;
  if (next < 0) {
    throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Insufficient Coin balance.');
  }

  const inserted = await tx.query<TransactionRow>(
    `INSERT INTO transactions (user_id, amount, type, reference, reason, created_by, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, amount, type, reference, created_at`,
    [
      input.userId,
      input.amount,
      input.type,
      input.reference ?? null,
      input.reason ?? null,
      input.createdBy ?? null,
      input.idempotencyKey ?? null,
    ],
  );
  await tx.query(`UPDATE wallets SET balance = $2 WHERE user_id = $1`, [input.userId, next]);
  return { transaction: toTransaction(inserted.rows[0]!), balance: next, duplicate: false };
}

/** Convenience wrapper: appends a Transaction in its own DB transaction. */
export function recordTransaction(db: Pick<Db, 'connect'>, input: LedgerEntryInput): Promise<LedgerResult> {
  return withTransaction(db, (tx) => appendTransaction(tx, input));
}

export async function getWallet(
  db: Pick<Db, 'query'>,
  userId: string,
): Promise<{ balance: number; lifetimeCoinsEarned: number }> {
  const { rows } = await db.query<{ balance: number; lifetime: string }>(
    `SELECT w.balance,
            COALESCE((SELECT SUM(t.amount) FROM transactions t
                      WHERE t.user_id = w.user_id AND t.type = 'earn'), 0) AS lifetime
       FROM wallets w WHERE w.user_id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
  return { balance: row.balance, lifetimeCoinsEarned: Number(row.lifetime) };
}

/** Transactions for one user, newest first (Requirement 6.5). */
export async function listTransactions(
  db: Pick<Db, 'query'>,
  userId: string,
  page: number,
  pageSize: number,
): Promise<{ items: Transaction[]; page: number; pageSize: number; total: number }> {
  const [count, rows] = await Promise.all([
    db.query<{ n: string }>(`SELECT count(*) AS n FROM transactions WHERE user_id = $1`, [userId]),
    db.query<TransactionRow>(
      `SELECT id, amount, type, reference, created_at FROM transactions
       WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [userId, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    items: rows.rows.map(toTransaction),
    page,
    pageSize,
    total: Number(count.rows[0]?.n ?? 0),
  };
}

/** Configured Daily_Cap (Coins per UTC day) from system_config. */
export async function getDailyCap(db: Pick<Db, 'query'>): Promise<number> {
  const { rows } = await db.query<{ daily_cap: number }>(`SELECT daily_cap FROM system_config WHERE id = 1`);
  return rows[0]?.daily_cap ?? 0;
}
