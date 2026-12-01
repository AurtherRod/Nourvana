-- 0003: rewards, redemptions, audit entries.
-- Requirements 7.6, 11.1, 11.5, 24.2.

CREATE TABLE rewards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  description text,
  image_url   text,
  coin_price  integer NOT NULL,
  stock       integer NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rewards_stock_non_negative CHECK (stock >= 0),
  CONSTRAINT rewards_coin_price_positive CHECK (coin_price > 0)
);
CREATE INDEX rewards_active_idx ON rewards (created_at DESC) WHERE active;
CREATE TRIGGER rewards_set_updated_at BEFORE UPDATE ON rewards
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE redemptions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  reward_id           uuid NOT NULL REFERENCES rewards (id) ON DELETE RESTRICT,
  status              text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'fulfilled', 'refunded')),
  coin_price          integer NOT NULL CHECK (coin_price > 0),
  idempotency_key     text NOT NULL,
  fulfillment_details jsonb,
  redeem_transaction_id uuid REFERENCES transactions (id) ON DELETE RESTRICT,
  refund_transaction_id uuid REFERENCES transactions (id) ON DELETE RESTRICT,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- 11.5
  CONSTRAINT redemptions_user_idempotency_key UNIQUE (user_id, idempotency_key)
);
CREATE INDEX redemptions_user_created_idx ON redemptions (user_id, created_at DESC, id DESC);
CREATE INDEX redemptions_status_idx ON redemptions (status, created_at DESC);
CREATE INDEX redemptions_reward_idx ON redemptions (reward_id);
CREATE TRIGGER redemptions_set_updated_at BEFORE UPDATE ON redemptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Append-only Audit_Log (24.2). No secrets are stored in before/after values (24.5).
CREATE TABLE audit_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id    uuid REFERENCES users (id) ON DELETE RESTRICT,
  action_type text NOT NULL,
  target_type text,
  target_id   uuid,
  reason      text,
  before_value jsonb,
  after_value  jsonb,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entries_created_idx ON audit_entries (created_at DESC, id DESC);
CREATE INDEX audit_entries_admin_created_idx ON audit_entries (admin_id, created_at DESC);
CREATE INDEX audit_entries_action_idx ON audit_entries (action_type);
CREATE INDEX audit_entries_target_idx ON audit_entries (target_type, target_id);
CREATE TRIGGER audit_entries_no_update_delete BEFORE UPDATE OR DELETE ON audit_entries
  FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER audit_entries_no_truncate BEFORE TRUNCATE ON audit_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();
