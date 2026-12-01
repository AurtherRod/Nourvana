-- 0004: external identities for Apple / Google sign-in. Requirement 1.10.
CREATE TABLE social_identities (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider   text NOT NULL CHECK (provider IN ('apple', 'google')),
  subject    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT social_identities_provider_subject_key UNIQUE (provider, subject)
);
CREATE INDEX social_identities_user_idx ON social_identities (user_id);
