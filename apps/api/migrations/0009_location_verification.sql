-- 0009: GPS step verification. Location fixes are kept only to check that steps were walked,
-- for 30 days, and are never shared with partners.
CREATE TABLE location_samples (
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_id   text NOT NULL,
  recorded_at timestamptz NOT NULL,
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon         double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  accuracy    real NOT NULL CHECK (accuracy >= 0),
  mocked      boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id, recorded_at)
);
CREATE INDEX location_samples_user_time_idx ON location_samples (user_id, recorded_at);

-- Points now come from verified steps; `steps` stays the measured total for display.
ALTER TABLE daily_scores ADD COLUMN verified_steps integer NOT NULL DEFAULT 0;
