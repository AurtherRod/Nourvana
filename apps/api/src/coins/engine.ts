import { withTransaction, type Db, type Queryable } from '../db.js';
import { appendTransaction } from '../ledger/service.js';
import { noopNotifier, type Notifier } from '../notifications/types.js';

export type CoinAwardOutcome =
  /** Awarded (possibly 0 Coins) and the Step_Record is now marked processed. */
  | 'awarded'
  /** The Step_Record was already processed; nothing changed. */
  | 'duplicate'
  /** Not eligible (not accepted / not approved from review); nothing was written. */
  | 'not_eligible'
  | 'not_found';

export interface CoinAwardResult {
  outcome: CoinAwardOutcome;
  /** Coins awarded by this call (0 for duplicate / not eligible / suspended). */
  coins: number;
  /** Transaction id of the earn entry, if any. */
  transactionId: string | null;
  /** True when this award brought the user's day total to the Daily_Cap. */
  capReached: boolean;
  userId: string | null;
}

interface StepRow {
  id: string;
  user_id: string;
  start_time: Date;
  steps: number;
  status: 'accepted' | 'rejected' | 'flagged';
  review_decision: 'approved' | 'rejected' | null;
}

const NOT_FOUND: CoinAwardResult = {
  outcome: 'not_found', coins: 0, transactionId: null, capReached: false, userId: null,
};

/** UTC calendar day (YYYY-MM-DD) of an instant; same convention as the Step_Validator. */
export const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Converts one Step_Record into Coins on the caller's transaction `q` (caller owns BEGIN/COMMIT).
 *
 * - Eligible: status `accepted`, or `flagged` and approved by review (Req 4.10, 18.4).
 * - The day is the UTC day of the record's start_time, so historical records are processed under
 *   their own day's counters (18.4). Config is read from system_config on every call (5.2, 5.3, 22.4).
 * - Per-user serialization: the Wallet row is locked first, then coin_awards is checked, so
 *   concurrent/at-least-once calls resolve to one award (5.7).
 * - Zero awards when earning is suspended (non-lifted suspension) or user is suspended/banned
 *   (5.9, 17.8); the record is still marked processed and counters are left untouched.
 * - Wallet and Ledger are updated via appendTransaction in the same transaction (5.5, 5.6).
 */
export async function processStepRecord(q: Queryable, stepRecordId: string): Promise<CoinAwardResult> {
  const rec = await q.query<StepRow>(
    `SELECT id, user_id, start_time, steps, status, review_decision
       FROM step_records WHERE id = $1`,
    [stepRecordId],
  );
  const record = rec.rows[0];
  if (!record) return NOT_FOUND;
  const userId = record.user_id;
  const result = (r: Partial<CoinAwardResult>): CoinAwardResult => ({
    outcome: 'awarded', coins: 0, transactionId: null, capReached: false, userId, ...r,
  });

  const eligible =
    record.status === 'accepted' || (record.status === 'flagged' && record.review_decision === 'approved');
  if (!eligible) return result({ outcome: 'not_eligible' });

  // Serialize all awards for this user.
  const wallet = await q.query(`SELECT 1 FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
  if (wallet.rows.length === 0) return NOT_FOUND;

  const existing = await q.query(`SELECT 1 FROM coin_awards WHERE step_record_id = $1`, [stepRecordId]);
  if (existing.rows.length > 0) return result({ outcome: 'duplicate' });

  const day = utcDay(record.start_time);

  const restricted = await q.query(
    `SELECT 1 FROM users WHERE id = $1 AND user_status IN ('suspended', 'banned')
     UNION ALL
     SELECT 1 FROM suspensions WHERE user_id = $1 AND status <> 'lifted'`,
    [userId],
  );
  if (restricted.rows.length > 0) {
    await q.query(
      `INSERT INTO coin_awards (step_record_id, transaction_id, user_id, award_day, coins)
       VALUES ($1, NULL, $2, $3, 0)`,
      [stepRecordId, userId, day],
    );
    return result({});
  }

  const cfg = await q.query<{ earning_rate: number; daily_cap: number; scoring_mode: string }>(
    `SELECT earning_rate, daily_cap, scoring_mode FROM system_config WHERE id = 1`,
  );
  const earningRate = cfg.rows[0]?.earning_rate ?? 1000;
  // In Nourvana mode steps are still counted here, but points are paid by the daily score.
  const dailyCap = cfg.rows[0]?.scoring_mode === 'legacy' ? (cfg.rows[0]?.daily_cap ?? 10) : 0;

  await q.query(
    `INSERT INTO user_daily_counters (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [userId, day],
  );
  const counter = await q.query<{ remainder_steps: number; coins_earned: number }>(
    `SELECT remainder_steps, coins_earned FROM user_daily_counters
      WHERE user_id = $1 AND day = $2 FOR UPDATE`,
    [userId, day],
  );
  const remainder = counter.rows[0]?.remainder_steps ?? 0;
  const earnedToday = counter.rows[0]?.coins_earned ?? 0;

  const totalSteps = remainder + record.steps;
  const potential = Math.floor(totalSteps / earningRate);
  const newRemainder = totalSteps % earningRate;
  const available = Math.max(0, dailyCap - earnedToday);
  const coins = Math.min(potential, available);
  const newEarned = earnedToday + coins;

  let transactionId: string | null = null;
  if (coins > 0) {
    const { transaction } = await appendTransaction(q, {
      userId,
      amount: coins,
      type: 'earn',
      reference: `step_record:${stepRecordId}`,
    });
    transactionId = transaction.id;
  }

  await q.query(
    `UPDATE user_daily_counters
        SET remainder_steps = $3, coins_earned = $4, accepted_steps = accepted_steps + $5
      WHERE user_id = $1 AND day = $2`,
    [userId, day, newRemainder, newEarned, record.steps],
  );
  await q.query(
    `INSERT INTO coin_awards (step_record_id, transaction_id, user_id, award_day, coins)
     VALUES ($1, $2, $3, $4, $5)`,
    [stepRecordId, transactionId, userId, day, coins],
  );

  return result({
    coins,
    transactionId,
    capReached: earnedToday < dailyCap && newEarned >= dailyCap,
  });
}

/** Fire-and-forget: never blocks, throws, or fails the award. */
export function dispatchAwardNotifications(notifier: Notifier, r: CoinAwardResult): void {
  if (r.outcome !== 'awarded' || !r.userId) return;
  const userId = r.userId;
  const run = (fn: () => Promise<void>): void => {
    try {
      void Promise.resolve(fn()).catch(() => {});
    } catch {
      /* ignore */
    }
  };
  if (r.coins > 0) run(() => notifier.coinsEarned(userId, r.coins));
  if (r.capReached) run(() => notifier.dailyCapReached(userId));
}

export interface CoinEngine {
  processStepRecord(stepRecordId: string): Promise<CoinAwardResult>;
}

/**
 * Engine bound to a Db: runs each award in its own DB transaction, then notifies fire-and-forget
 * after commit. A unique-violation race on coin_awards is treated as a duplicate.
 */
export function createCoinEngine(db: Pick<Db, 'connect'>, notifier: Notifier = noopNotifier): CoinEngine {
  return {
    async processStepRecord(stepRecordId) {
      let result: CoinAwardResult;
      try {
        result = await withTransaction(db, (tx) => processStepRecord(tx, stepRecordId));
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          return { ...NOT_FOUND, outcome: 'duplicate' };
        }
        throw err;
      }
      dispatchAwardNotifications(notifier, result);
      return result;
    },
  };
}
