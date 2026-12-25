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
