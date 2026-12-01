import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  NotificationSettingsSchema,
  RegisterDeviceTokenRequestSchema,
  UpdateNotificationSettingsRequestSchema,
  type NotificationSettings,
  type RegisterDeviceTokenRequest,
  type UpdateNotificationSettingsRequest,
} from '@fitbro/shared';
import { requireAuth } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';

export interface NotificationRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query'>;
  jwtSecret: string;
}

interface SettingsRow {
  coins_earned: boolean;
  cap_reached: boolean;
  redemption: boolean;
  account: boolean;
  daily_reminder: boolean;
  reminder_time: string;
  timezone: string;
}

const DEFAULT_SETTINGS: NotificationSettings = {
  coinsEarned: true,
  capReached: true,
  redemption: true,
  account: true,
  dailyReminder: false,
  reminderTime: '20:00',
  timezone: 'UTC',
};

const toSettings = (r: SettingsRow): NotificationSettings => ({
  coinsEarned: r.coins_earned,
  capReached: r.cap_reached,
  redemption: r.redemption,
  account: r.account,
  dailyReminder: r.daily_reminder,
  reminderTime: r.reminder_time.slice(0, 5),
  timezone: r.timezone,
});

async function loadSettings(db: Pick<Db, 'query'>, userId: string): Promise<NotificationSettings> {
  const { rows } = await db.query<SettingsRow>(
    `SELECT coins_earned, cap_reached, redemption, account, daily_reminder,
            reminder_time::text AS reminder_time, timezone
       FROM notification_settings WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ? toSettings(rows[0]) : DEFAULT_SETTINGS;
}

export function registerNotificationRoutes({ app, registry, db, jwtSecret }: NotificationRouteDeps): void {
  const auth = requireAuth({ db, jwtSecret });

  // 9.1: the token belongs to whichever user registered it most recently (shared devices).
  defineRoute(app, registry, {
    method: 'post',
    path: '/devices',
    summary: 'Register or refresh a push Device_Token for the signed-in user',
    body: RegisterDeviceTokenRequestSchema,
    responses: { 200: z.object({ registered: z.literal(true) }) },
    preHandler: [auth],
    handler: async (req) => {
      const { token, platform } = req.body as RegisterDeviceTokenRequest;
      await db.query(
        `INSERT INTO device_tokens (user_id, token, platform) VALUES ($1, $2, $3)
         ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform`,
        [req.auth!.userId, token, platform],
      );
      return { registered: true };
    },
  });

  defineRoute(app, registry, {
    method: 'get',
    path: '/notifications/settings',
    summary: 'Notification settings per category',
    responses: { 200: NotificationSettingsSchema },
    preHandler: [auth],
    handler: async (req) => loadSettings(db, req.auth!.userId),
  });

  // 9.6: disabling a category stops that category's notifications.
  defineRoute(app, registry, {
    method: 'put',
    path: '/notifications/settings',
    summary: 'Update notification settings (partial)',
    body: UpdateNotificationSettingsRequestSchema,
    responses: { 200: NotificationSettingsSchema },
    preHandler: [auth],
    handler: async (req) => {
      const userId = req.auth!.userId;
      const patch = req.body as UpdateNotificationSettingsRequest;
      if (patch.timezone !== undefined) {
        const { rows } = await db.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [patch.timezone]);
        if (rows.length === 0) {
          throw new AppError(400, 'VALIDATION_ERROR', 'The request could not be processed.', [
            { path: 'timezone', message: 'Unknown time zone.' },
          ]);
        }
      }
      const next = { ...(await loadSettings(db, userId)), ...patch };
      await db.query(
        `INSERT INTO notification_settings
           (user_id, coins_earned, cap_reached, redemption, account, daily_reminder, reminder_time, timezone)
         VALUES ($1, $2, $3, $4, $5, $6, $7::time, $8)
         ON CONFLICT (user_id) DO UPDATE SET
           coins_earned = EXCLUDED.coins_earned, cap_reached = EXCLUDED.cap_reached,
           redemption = EXCLUDED.redemption, account = EXCLUDED.account,
           daily_reminder = EXCLUDED.daily_reminder, reminder_time = EXCLUDED.reminder_time,
           timezone = EXCLUDED.timezone`,
        [
          userId,
          next.coinsEarned,
          next.capReached,
          next.redemption,
          next.account,
          next.dailyReminder,
          next.reminderTime,
          next.timezone,
        ],
      );
      return next;
    },
  });
}
