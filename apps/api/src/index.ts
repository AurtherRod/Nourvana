import { buildApp } from './app.js';
import { JwksSocialVerifier } from './auth/social.js';
import { createDb } from './db.js';
import { ExpoPushClient } from './notifications/expo.js';
import { startReminderScheduler } from './notifications/reminders.js';
import { NotificationService } from './notifications/service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required');
}

const jwtSecret = process.env.JWT_ACCESS_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_ACCESS_SECRET is required and must be at least 32 characters');
}
const db = createDb(databaseUrl);
const googleClientIds = (process.env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const social = new JwksSocialVerifier({ appleClientId: process.env.APPLE_CLIENT_ID, googleClientIds });
// Shared with the Coin_Engine and admin modules (coinsEarned, dailyCapReached, redemptionStatusChanged, userStatusChanged).
const notifications = new NotificationService({ db, push: new ExpoPushClient(undefined, process.env.EXPO_ACCESS_TOKEN) });
const stopReminders = startReminderScheduler(db, notifications);

const { app } = buildApp({ db, notifier: notifications, auth: { db, jwtSecret, social } });
const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3000);

await app.listen({ port, host: '0.0.0.0' });

const shutdown = async () => {
  stopReminders();
  await app.close();
  await notifications.flush();
  await db.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
