CREATE TYPE work_mode AS ENUM ('REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN');
CREATE TYPE hiring_status AS ENUM ('ACTIVE_RELEVANT', 'SIGNAL_RELEVANT', 'UNRELATED_OPENING', 'UNKNOWN');
CREATE TYPE email_source AS ENUM ('NONE', 'PUBLICLY_LISTED');
CREATE TYPE verification_status AS ENUM ('UNKNOWN', 'DOMAIN_VALID', 'MAILBOX_VERIFIED', 'INVALID', 'CATCH_ALL_OR_UNKNOWN');
CREATE TYPE match_mode AS ENUM ('DETERMINISTIC', 'HYBRID');
CREATE TYPE outreach_channel AS ENUM ('EMAIL', 'LINKEDIN', 'X');
CREATE TYPE outreach_status AS ENUM ('DRAFT', 'READY', 'TEST_SENT', 'CONTACTED', 'REPLIED', 'INTERVIEW', 'REJECTED', 'CLOSED');

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  settings_json jsonb NOT NULL DEFAULT '{}',
  dataset_revision integer NOT NULL DEFAULT 0,
  dataset_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL UNIQUE REFERENCES workspaces ON DELETE CASCADE,
  display_name text NOT NULL,
  headline text NOT NULL DEFAULT '',
  bio text NOT NULL DEFAULT '',
  education_json jsonb NOT NULL DEFAULT '[]',
  experience_json jsonb NOT NULL DEFAULT '[]',
  skills_json jsonb NOT NULL DEFAULT '[]',
  interests_json jsonb NOT NULL DEFAULT '[]',
  links_json jsonb NOT NULL DEFAULT '[]',
  preferences_json jsonb NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  technologies_json jsonb NOT NULL DEFAULT '[]',
  category_tags_json jsonb NOT NULL DEFAULT '[]',
  achievements_json jsonb NOT NULL DEFAULT '[]',
  url text
);
CREATE INDEX projects_profile_idx ON projects (profile_id);

CREATE TABLE startups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  name text NOT NULL,
  normalized_domain text,
  website text,
  description text NOT NULL,
  industry_tags_json jsonb NOT NULL DEFAULT '[]',
  tech_stack_json jsonb NOT NULL DEFAULT '[]',
  country text NOT NULL,
  city text,
  funding_stage text,
  team_size_band text,
  work_mode work_mode NOT NULL DEFAULT 'UNKNOWN',
  hiring_status hiring_status NOT NULL DEFAULT 'UNKNOWN',
  hiring_roles_json jsonb NOT NULL DEFAULT '[]',
  hiring_evidence_date date,
  compensation_info text,
  verification_status verification_status NOT NULL DEFAULT 'UNKNOWN'
    CHECK (verification_status IN ('UNKNOWN', 'DOMAIN_VALID')),
  domain_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, normalized_domain),
  UNIQUE (id, workspace_id),
  CHECK (website IS NULL OR website ~* '^https?://[^[:space:]]+$')
);

CREATE TABLE contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  startup_id uuid NOT NULL,
  name text NOT NULL,
  normalized_name text NOT NULL,
  title text NOT NULL,
  bio text,
  education_json jsonb NOT NULL DEFAULT '[]',
  experience_json jsonb NOT NULL DEFAULT '[]',
  interests_json jsonb NOT NULL DEFAULT '[]',
  public_business_email text,
  email_source email_source NOT NULL DEFAULT 'NONE',
  verification_status verification_status NOT NULL DEFAULT 'UNKNOWN',
  email_checked_at timestamptz,
  linkedin_url text,
  x_url text,
  source_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (startup_id, workspace_id) REFERENCES startups (id, workspace_id) ON DELETE CASCADE,
  UNIQUE (startup_id, normalized_name),
  UNIQUE (id, workspace_id),
  CHECK ((email_source = 'NONE') = (public_business_email IS NULL))
);

CREATE TABLE source_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  startup_id uuid REFERENCES startups ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts ON DELETE CASCADE,
  field text NOT NULL,
  value_text text NOT NULL,
  url text NOT NULL CHECK (url ~* '^https?://[^[:space:]]+$'),
  observed_at date NOT NULL,
  notes text,
  CHECK (num_nonnulls(startup_id, contact_id) = 1)
);
CREATE INDEX source_evidence_startup_idx ON source_evidence (startup_id);
CREATE INDEX source_evidence_contact_idx ON source_evidence (contact_id);

CREATE TABLE templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  channel outreach_channel NOT NULL,
  subject_template text,
  body_template text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug),
  UNIQUE (id, workspace_id)
);
CREATE UNIQUE INDEX templates_default_idx ON templates (workspace_id, channel) WHERE is_default;

CREATE TABLE match_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  profile_revision integer NOT NULL CHECK (profile_revision > 0),
  dataset_revision integer NOT NULL CHECK (dataset_revision >= 0),
  weights_json jsonb NOT NULL DEFAULT '{}',
  mode match_mode NOT NULL,
  config_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING', 'COMPLETE', 'FAILED')),
  fallback_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (id, workspace_id)
);
CREATE INDEX match_runs_workspace_idx ON match_runs (workspace_id, created_at DESC);

CREATE TABLE match_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  run_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  deterministic_score double precision NOT NULL CHECK (deterministic_score BETWEEN 0 AND 100),
  evidence_coverage double precision NOT NULL CHECK (evidence_coverage BETWEEN 0 AND 1),
  semantic_score double precision CHECK (semantic_score BETWEEN 0 AND 100),
  final_score double precision NOT NULL CHECK (final_score BETWEEN 0 AND 100),
  rank integer NOT NULL CHECK (rank > 0),
  breakdown_json jsonb NOT NULL DEFAULT '{}',
  reason_json jsonb NOT NULL DEFAULT '[]',
  FOREIGN KEY (run_id, workspace_id) REFERENCES match_runs (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (contact_id, workspace_id) REFERENCES contacts (id, workspace_id) ON DELETE CASCADE,
  UNIQUE (run_id, contact_id),
  UNIQUE (run_id, rank)
);
CREATE INDEX match_results_contact_idx ON match_results (contact_id);

CREATE TABLE outreach (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  template_id uuid,
  channel outreach_channel NOT NULL DEFAULT 'EMAIL',
  subject text,
  body text NOT NULL,
  status outreach_status NOT NULL DEFAULT 'DRAFT',
  draft_mode text NOT NULL CHECK (draft_mode IN ('AI', 'TEMPLATE', 'MANUAL')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  approved_revision integer,
  approved_at timestamptz,
  sent_at timestamptz,
  next_follow_up_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, workspace_id) REFERENCES contacts (id, workspace_id),
  FOREIGN KEY (template_id, workspace_id) REFERENCES templates (id, workspace_id) ON DELETE SET NULL (template_id),
  CHECK (approved_revision IS NULL OR approved_revision = revision),
  CHECK ((approved_revision IS NULL) = (approved_at IS NULL))
);
CREATE INDEX outreach_contact_idx ON outreach (contact_id);
CREATE INDEX outreach_workspace_status_idx ON outreach (workspace_id, status);
CREATE INDEX outreach_follow_up_idx ON outreach (workspace_id, next_follow_up_at) WHERE next_follow_up_at IS NOT NULL;

CREATE TABLE outreach_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outreach_id uuid NOT NULL REFERENCES outreach ON DELETE CASCADE,
  type text NOT NULL,
  metadata_json jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outreach_events_history_idx ON outreach_events (outreach_id, occurred_at);

CREATE TABLE test_send_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outreach_id uuid NOT NULL REFERENCES outreach ON DELETE CASCADE,
  draft_revision integer NOT NULL CHECK (draft_revision > 0),
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'FAILED', 'UNKNOWN')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outreach_id, idempotency_key),
  UNIQUE (outreach_id, draft_revision)
);
