-- 0002: system config, step records, suspensions, ledger, coin awards, daily counters.
-- Requirements 5.2, 5.3, 6.1, 11.1, 11.4, 11.5, 11.7.

-- Single-row configuration (id is forced to 1). Defaults: 1000 steps/Coin, 10 Coins/day.
CREATE TABLE system_config (
  id            smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  earning_rate  integer NOT NULL DEFAULT 1000 CHECK (earning_rate BETWEEN 1 AND 100000),
  daily_cap     integer NOT NULL DEFAULT 10 CHECK (daily_cap BETWEEN 0 AND 10000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO system_config (id, earning_rate, daily_cap) VALUES (1, 1000, 10);
CREATE TRIGGER system_config_set_updated_at BEFORE UPDATE ON system_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE step_records (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  device_id        text NOT NULL,
  start_time       timestamptz NOT NULL,
  end_time         timestamptz NOT NULL,
  steps            integer NOT NULL CHECK (steps >= 0),
  data_source      text NOT NULL,
  tamper_indicator boolean NOT NULL DEFAULT false,
  status           text NOT NULL CHECK (status IN ('accepted', 'rejected', 'flagged')),
  reason_code      text,
  reviewed         boolean NOT NULL DEFAULT false,
  review_decision  text CHECK (review_decision IN ('approved', 'rejected')),
  reviewed_by      uuid REFERENCES users (id) ON DELETE RESTRICT,
  reviewed_at      timestamptz,
  review_reason    text,
  received_at      timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- 11.4; also the duplicate-detection key for POST /steps.
  CONSTRAINT step_records_interval_key UNIQUE (user_id, device_id, start_time, end_time),
  -- 4.11: rejected and flagged records must carry a reason code.
  CONSTRAINT step_records_reason_required CHECK (status = 'accepted' OR reason_code IS NOT NULL)
);
CREATE INDEX step_records_user_received_idx ON step_records (user_id, received_at);
CREATE INDEX step_records_user_time_idx ON step_records (user_id, start_time, end_time);
CREATE INDEX step_records_pending_review_idx ON step_records (created_at)
  WHERE status = 'flagged' AND NOT reviewed;
CREATE TRIGGER step_records_set_updated_at BEFORE UPDATE ON step_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE suspensions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- pending_review: earning suspended, awaiting decision; confirmed: kept; lifted: earning restored.
  status      text NOT NULL DEFAULT 'pending_review'
              CHECK (status IN ('pending_review', 'confirmed', 'lifted')),
  source      text NOT NULL CHECK (source IN ('automatic', 'admin')),
  reason      text,
  decided_by  uuid REFERENCES users (id) ON DELETE RESTRICT,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suspensions_user_idx ON suspensions (user_id);
-- At most one active (non-lifted) suspension per user.
CREATE UNIQUE INDEX suspensions_one_active_per_user
  ON suspensions (user_id) WHERE status <> 'lifted';
CREATE INDEX suspensions_pending_idx ON suspensions (created_at) WHERE status = 'pending_review';
CREATE TRIGGER suspensions_set_updated_at BEFORE UPDATE ON suspensions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Append-only Ledger (6.1). Corrections are new adjustment/refund rows (6.7).
CREATE TABLE transactions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  amount          integer NOT NULL CHECK (amount <> 0),
  type            text NOT NULL CHECK (type IN ('earn', 'redeem', 'refund', 'adjustment')),
  reference       text,
  reason          text,
  created_by      uuid REFERENCES users (id) ON DELETE RESTRICT,
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- 11.5 (Transactions): NULL keys are distinct, so only keyed rows are de-duplicated.
  CONSTRAINT transactions_user_idempotency_key UNIQUE (user_id, idempotency_key),
  CONSTRAINT transactions_sign_by_type CHECK (
    (type = 'earn' AND amount > 0) OR
    (type = 'redeem' AND amount < 0) OR
    (type = 'refund' AND amount > 0) OR
    type = 'adjustment'
  )
);
CREATE INDEX transactions_user_created_idx ON transactions (user_id, created_at DESC, id DESC);
CREATE TRIGGER transactions_no_update_delete BEFORE UPDATE OR DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER transactions_no_truncate BEFORE TRUNCATE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- Coin_Engine idempotency (5.7): one row per processed Step_Record. transaction_id is NULL
-- when the award was 0 Coins (no Transaction is written for a zero amount).
CREATE TABLE coin_awards (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  step_record_id  uuid NOT NULL REFERENCES step_records (id) ON DELETE RESTRICT,
  transaction_id  uuid REFERENCES transactions (id) ON DELETE RESTRICT,
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  award_day       date NOT NULL,
  coins           integer NOT NULL CHECK (coins >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coin_awards_step_record_key UNIQUE (step_record_id),
  CONSTRAINT coin_awards_tx_matches_coins CHECK ((coins = 0) = (transaction_id IS NULL))
);
CREATE INDEX coin_awards_transaction_idx ON coin_awards (transaction_id);
CREATE INDEX coin_awards_user_day_idx ON coin_awards (user_id, award_day);

-- Per-user, per-UTC-day counters: remainder steps carried forward and Coins earned (5.3, 5.4, 5.8).
CREATE TABLE user_daily_counters (
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  day             date NOT NULL,
  remainder_steps integer NOT NULL DEFAULT 0 CHECK (remainder_steps >= 0),
  coins_earned    integer NOT NULL DEFAULT 0 CHECK (coins_earned >= 0),
  accepted_steps  integer NOT NULL DEFAULT 0 CHECK (accepted_steps >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);
CREATE TRIGGER user_daily_counters_set_updated_at BEFORE UPDATE ON user_daily_counters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
