-- 0007: waitlist approval issues a single-use invite code; registration consumes it.
ALTER TABLE waitlist
  ADD COLUMN invite_code text,
  ADD COLUMN approved_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN used_at     timestamptz;
CREATE UNIQUE INDEX waitlist_invite_code_key ON waitlist (invite_code) WHERE invite_code IS NOT NULL;
CREATE INDEX waitlist_status_created_idx ON waitlist (status, created_at);
