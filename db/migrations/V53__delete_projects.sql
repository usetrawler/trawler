ALTER TABLE first_runs_on_us DROP CONSTRAINT first_runs_on_us_run_id_org_id_fkey;
ALTER TABLE first_runs_on_us ALTER COLUMN run_id DROP NOT NULL;
ALTER TABLE first_runs_on_us ADD FOREIGN KEY (run_id, org_id) REFERENCES runs (id, org_id) ON DELETE SET NULL (run_id);

CREATE TABLE deleted_usage (
  org_id text NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  day date NOT NULL,
  runs integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  last_run_number integer NOT NULL DEFAULT 0,
  spent_usd numeric(14, 6) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  PRIMARY KEY (org_id, day)
);
CALL make_tenant_table('deleted_usage');

CREATE TABLE files_to_remove (
  storage_key text PRIMARY KEY,
  org_id text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_to_remove_queued_idx ON files_to_remove (queued_at);
CALL make_tenant_table('files_to_remove');

CREATE TABLE deleted_mcp_runs (
  run_id uuid PRIMARY KEY,
  org_id text NOT NULL,
  grant_id uuid NOT NULL REFERENCES mcp_grants (id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  held_usd numeric(14, 6) NOT NULL CHECK (held_usd >= 0)
);
CREATE INDEX deleted_mcp_runs_grant_idx ON deleted_mcp_runs (grant_id, started_at);
CALL make_tenant_table('deleted_mcp_runs');

CREATE INDEX llm_usage_job_idx ON llm_usage (job_id);
CREATE INDEX plans_created_by_run_idx ON plans (created_by_run_id) WHERE created_by_run_id IS NOT NULL;
CREATE INDEX plans_source_plan_idx ON plans (source_plan_id) WHERE source_plan_id IS NOT NULL;
CREATE INDEX finding_dismissals_matched_idx ON finding_dismissals (matched_run_id, matched_finding_key) WHERE matched_run_id IS NOT NULL;
