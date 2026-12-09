-- 0006: Nourvana Club. Member details, consent log, invites/waitlist, daily scoring, tiered partner rewards.
ALTER TABLE users
  ADD COLUMN date_of_birth       date,
  ADD COLUMN sex                 text CHECK (sex IN ('male', 'female', 'other', 'prefer_not_to_say')),
  ADD COLUMN height_cm           numeric(5,1) CHECK (height_cm IS NULL OR height_cm BETWEEN 50 AND 260),
  ADD COLUMN weight_kg           numeric(5,1) CHECK (weight_kg IS NULL OR weight_kg BETWEEN 15 AND 400),
  ADD COLUMN city                text,
  ADD COLUMN country             text,
  ADD COLUMN language            text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi', 'bn')),
  ADD COLUMN reward_categories   text[] NOT NULL DEFAULT '{}',
  ADD COLUMN screen_limit_minutes integer CHECK (screen_limit_minutes IS NULL OR screen_limit_minutes BETWEEN 15 AND 1440),
  ADD COLUMN setup_completed_at  timestamptz,
  ADD COLUMN invite_code         text,
  ADD COLUMN invited_by          uuid REFERENCES users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX users_invite_code_key ON users (invite_code) WHERE invite_code IS NOT NULL;

-- Append-only consent log: one row per grant or withdrawal.
CREATE TABLE consent_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose        text NOT NULL CHECK (purpose IN ('required', 'partner_sharing')),
  granted        boolean NOT NULL,
  policy_version text NOT NULL,
  language       text NOT NULL CHECK (language IN ('en', 'hi', 'bn')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_log_user_purpose_idx ON consent_log (user_id, purpose, created_at DESC);
CREATE TRIGGER consent_log_no_update BEFORE UPDATE ON consent_log
  FOR EACH ROW EXECUTE FUNCTION reject_modification();

CREATE TABLE waitlist (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  approved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX waitlist_email_lower_key ON waitlist (lower(email));

-- Member-entered daily data. Steps from auto-sync live in user_daily_counters.
CREATE TABLE daily_logs (
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day            date NOT NULL,
  manual_steps   integer CHECK (manual_steps IS NULL OR manual_steps BETWEEN 0 AND 200000),
  screen_minutes integer CHECK (screen_minutes IS NULL OR screen_minutes BETWEEN 0 AND 1440),
  sleep_minutes  integer CHECK (sleep_minutes IS NULL OR sleep_minutes BETWEEN 0 AND 1440),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);
CREATE TRIGGER daily_logs_set_updated_at BEFORE UPDATE ON daily_logs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One scored row per logged day. `awarded` is what has already been paid into the wallet.
CREATE TABLE daily_scores (
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day             date NOT NULL,
  steps           integer NOT NULL DEFAULT 0,
  step_points     integer NOT NULL DEFAULT 0,
  screen_points   integer NOT NULL DEFAULT 0,
  discipline_points integer NOT NULL DEFAULT 0,
  streak_days     integer NOT NULL DEFAULT 1,
  multiplier      numeric(4,2) NOT NULL DEFAULT 1.00,
  points          integer NOT NULL DEFAULT 0,
  awarded         integer NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);
CREATE TRIGGER daily_scores_set_updated_at BEFORE UPDATE ON daily_scores
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 'nourvana': points come from the daily score; 'legacy': the steps-to-coins engine awards.
ALTER TABLE system_config
  ADD COLUMN scoring_mode text NOT NULL DEFAULT 'nourvana' CHECK (scoring_mode IN ('nourvana', 'legacy'));

ALTER TABLE rewards
  ADD COLUMN category      text CHECK (category IN ('entertainment', 'food_beverage', 'e_commerce', 'travel')),
  ADD COLUMN required_tier text NOT NULL DEFAULT 'nour' CHECK (required_tier IN ('nour', 'rise', 'flow', 'nirvana')),
  ADD COLUMN partner_name  text,
  ADD COLUMN partner_url   text,
  ADD COLUMN coupon_code   text;

ALTER TABLE redemptions
  ADD COLUMN redemption_token text,
  ADD COLUMN partner_shared   boolean NOT NULL DEFAULT false,
  ADD COLUMN claim_mode       text CHECK (claim_mode IN ('partner', 'coupon'));
CREATE UNIQUE INDEX redemptions_token_key ON redemptions (redemption_token) WHERE redemption_token IS NOT NULL;
