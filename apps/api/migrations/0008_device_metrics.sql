-- 0008: screen time and sleep come only from the device (Usage access / Health Connect / HealthKit).
-- Manual steps are no longer scored. Screen time for a day is locked to the first reporting device.
ALTER TABLE daily_logs
  ADD COLUMN screen_device_id   text,
  ADD COLUMN screen_reported_at timestamptz,
  ADD COLUMN sleep_reported_at  timestamptz,
  ADD COLUMN untrusted          boolean NOT NULL DEFAULT false;
-- Anything recorded before this migration was typed by hand: keep it for history, never score it.
UPDATE daily_logs SET untrusted = true WHERE screen_minutes IS NOT NULL OR manual_steps IS NOT NULL;
COMMENT ON COLUMN daily_logs.manual_steps IS 'Deprecated: typed steps are no longer accepted or scored.';
