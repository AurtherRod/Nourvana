import type { NotificationSettings } from '@fitbro/shared';

type BooleanKeys = {
  [K in keyof NotificationSettings]: NotificationSettings[K] extends boolean ? K : never;
}[keyof NotificationSettings];

export const SETTING_TOGGLES: { key: BooleanKeys; label: string }[] = [
  { key: 'coinsEarned', label: 'Coins earned' },
  { key: 'capReached', label: 'Daily cap reached' },
  { key: 'redemption', label: 'Redemption updates' },
  { key: 'account', label: 'Account updates' },
  { key: 'dailyReminder', label: 'Daily reminder' },
];

/** Same format the API accepts: 24 hour HH:MM. */
export const REMINDER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
