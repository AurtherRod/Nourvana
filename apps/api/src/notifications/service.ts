import type { NotificationCategory } from '@fitbro/shared';
import type { Queryable } from '../db.js';
import { stdoutSink, type LogSink } from '../logging.js';
import type { PushClient } from './expo.js';
import type { Notifier } from './types.js';

export interface NotificationPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

/** Retries after the first attempt (9.8): up to 4 attempts in total. */
export const MAX_RETRIES = 3;

const CATEGORY_COLUMN: Record<NotificationCategory, string> = {
  coins_earned: 'coins_earned',
  cap_reached: 'cap_reached',
  redemption: 'redemption',
  account: 'account',
  daily_reminder: 'daily_reminder',
};

export interface NotificationServiceDeps {
  db: Queryable;
  push: PushClient;
  /** Delay before retry number `retry` (1-based). Defaults to exponential backoff from 500 ms. */
  backoffMs?: (retry: number) => number;
  sleep?: (ms: number) => Promise<void>;
  logSink?: LogSink;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class NotificationService implements Notifier {
  private readonly pending = new Set<Promise<void>>();
  private readonly backoffMs: (retry: number) => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: LogSink;

  constructor(private readonly deps: NotificationServiceDeps) {
    this.backoffMs = deps.backoffMs ?? ((retry) => 500 * 2 ** (retry - 1));
    this.sleep = deps.sleep ?? defaultSleep;
    this.log = deps.logSink ?? stdoutSink;
  }

  /**
   * Fire-and-forget: schedules delivery and returns immediately, so the originating operation is
   * never blocked or failed by notification problems (9.8). Use `flush()` to wait in tests/shutdown.
   */
  sendNotification(userId: string, category: NotificationCategory, payload: NotificationPayload): void {
    const task: Promise<void> = this.deliver(userId, category, payload)
      .catch((err: unknown) => {
        this.log({
          level: 'error',
          msg: 'notification_failed',
          category,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => this.pending.delete(task));
    this.pending.add(task);
  }

  /** Resolves once all in-flight deliveries (including retries) have finished. */
  async flush(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  // Trigger helpers -------------------------------------------------------------------------

  /** Coin_Engine hook (9.2). */
  async coinsEarned(userId: string, coins: number): Promise<void> {
    this.sendNotification(userId, 'coins_earned', {
      title: 'Coins earned',
      body: `You earned ${coins} ${coins === 1 ? 'Coin' : 'Coins'}.`,
      data: { type: 'coins_earned', coins },
    });
  }

  /** Coin_Engine hook (9.3). */
  async dailyCapReached(userId: string): Promise<void> {
    this.sendNotification(userId, 'cap_reached', {
      title: 'Daily cap reached',
      body: 'You reached your daily Coin cap. Come back tomorrow to earn more.',
      data: { type: 'cap_reached' },
    });
  }

  /** Redemption status change (9.4). */
  async redemptionStatusChanged(userId: string, status: string, rewardName?: string): Promise<void> {
    this.sendNotification(userId, 'redemption', {
      title: 'Redemption update',
      body: rewardName
        ? `Your redemption of ${rewardName} is now ${status}.`
        : `Your redemption is now ${status}.`,
      data: { type: 'redemption', status },
    });
  }

  /** User_Status change (17.10). */
  async userStatusChanged(userId: string, status: string): Promise<void> {
    this.sendNotification(userId, 'account', {
      title: 'Account status changed',
      body: `Your account status is now ${status}.`,
      data: { type: 'account', status },
    });
  }

  async dailyReminder(userId: string): Promise<void> {
    this.sendNotification(userId, 'daily_reminder', {
      title: 'Time to walk',
      body: "You haven't earned any Coins today. Take a few steps to start earning.",
      data: { type: 'daily_reminder' },
    });
  }

  // Delivery --------------------------------------------------------------------------------

  private async deliver(userId: string, category: NotificationCategory, payload: NotificationPayload): Promise<void> {
    const column = CATEGORY_COLUMN[category];
    const { rows: settings } = await this.deps.db.query<{ enabled: boolean }>(
      `SELECT ${column} AS enabled FROM notification_settings WHERE user_id = $1`,
      [userId],
    );
    // No settings row: defaults apply (everything on except the opt-in daily reminder).
    const enabled = settings[0] ? settings[0].enabled : category !== 'daily_reminder';
    if (!enabled) return;

    const { rows: tokens } = await this.deps.db.query<{ id: string; token: string; platform: string }>(
      'SELECT id, token, platform FROM device_tokens WHERE user_id = $1',
      [userId],
    );
    await Promise.all(tokens.map((t) => this.deliverToToken(userId, category, payload, t)));
  }

  private async deliverToToken(
    userId: string,
    category: NotificationCategory,
    payload: NotificationPayload,
    device: { id: string; token: string; platform: string },
  ): Promise<void> {
    let lastError = 'unknown error';
    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      if (attempt > 1) await this.sleep(this.backoffMs(attempt - 1));
      const result = await this.deps.push.send({ to: device.token, ...payload });
      if (result.status === 'ok') return;
      if (result.status === 'invalid_token') {
        await this.deps.db.query('DELETE FROM device_tokens WHERE id = $1', [device.id]); // 9.7
        return;
      }
      lastError = result.message;
    }
    await this.deps.db.query(
      `INSERT INTO notification_failures (user_id, category, platform, attempts, error)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, category, device.platform, MAX_RETRIES + 1, lastError.slice(0, 500)],
    );
    this.log({ level: 'error', msg: 'notification_delivery_failed', category, platform: device.platform, errorMessage: lastError });
  }
}
