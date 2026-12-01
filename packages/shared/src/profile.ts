import { z } from 'zod';
import { DisplayNameSchema, EmailSchema, IsoTimestampSchema, UuidSchema } from './common.js';

export const ProfileSchema = z.object({
  id: UuidSchema,
  displayName: DisplayNameSchema,
  avatarUrl: z.string().url().nullable(),
  email: EmailSchema,
  createdAt: IsoTimestampSchema,
});
export type Profile = z.infer<typeof ProfileSchema>;

export const UpdateProfileRequestSchema = z.object({ displayName: DisplayNameSchema });
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const NotificationCategorySchema = z.enum(['coins_earned', 'cap_reached', 'redemption', 'account', 'daily_reminder']);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

export const RegisterDeviceTokenRequestSchema = z.object({
  token: z.string().min(1),
  platform: z.enum(['ios', 'android']),
});
export type RegisterDeviceTokenRequest = z.infer<typeof RegisterDeviceTokenRequestSchema>;

export const NotificationSettingsSchema = z.object({
  coinsEarned: z.boolean(),
  capReached: z.boolean(),
  redemption: z.boolean(),
  account: z.boolean(),
  dailyReminder: z.boolean(),
  /** Local time of day, HH:MM (24 hour). */
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** IANA time zone name, e.g. Europe/Berlin. */
  timezone: z.string().min(1).max(64),
});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

export const UpdateNotificationSettingsRequestSchema = NotificationSettingsSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  { message: 'At least one setting is required.' },
);
export type UpdateNotificationSettingsRequest = z.infer<typeof UpdateNotificationSettingsRequestSchema>;
