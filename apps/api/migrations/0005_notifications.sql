-- Notification settings and delivery failure records (Requirements 9.5, 9.6, 9.8).

-- One row per user, created on first settings update. A missing row means defaults:
-- every category on except daily_reminder (opt-in, 9.5).
CREATE TABLE notification_settings (
  user_id            uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  coins_earned       boolean NOT NULL DEFAULT true,
  cap_reached        boolean NOT NULL DEFAULT true,
  redemption         boolean NOT NULL DEFAULT true,
  account            boolean NOT NULL DEFAULT true,
  daily_reminder     boolean NOT NULL DEFAULT false,
  -- Chosen local time of day and IANA time zone for the daily reminder.
  reminder_time      time NOT NULL DEFAULT '20:00',
  timezone           text NOT NULL DEFAULT 'UTC',
  -- Local date of the last reminder claimed, so a reminder is sent at most once per local day.
  last_reminder_date date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER notification_settings_set_updated_at BEFORE UPDATE ON notification_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Final delivery failures after all retries (9.8). The device token may already be deleted,
-- so it is not a foreign key.
CREATE TABLE notification_failures (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category   text NOT NULL,
  platform   text,
  attempts   integer NOT NULL CHECK (attempts > 0),
  error      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_failures_user_idx ON notification_failures (user_id, created_at);
