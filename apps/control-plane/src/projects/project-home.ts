import { sql } from "kysely";
import type { Tx } from "../db/tenancy.ts";
import { runLinesByIds, workspaceRuns, type RunLine } from "./overview.ts";

export interface OpenFinding {
  projectId: string;
  key: string;
  title: string;
  severity: string;
  person: string | null;
  personIndex: number | null;
  screenshot: string | null;
  source: string;
  runNumber: number;
  reportedAt: Date;
}

export interface PullRequestLine {
  number: number;
  title: string | null;
  url: string | null;
  plan: { id: string | null; label: string; ofPullRequest: boolean };
  run: RunLine;
}

const prSource = sql<string | null>`CASE WHEN r.pull_request->>'number' IS NOT NULL THEN concat(lower(btrim(coalesce(r.pull_request->>'repository', ''))), '#', r.pull_request->>'number') END`;
const SEVERITY_RANK = sql<number>`CASE f.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END`;

export async function openFindings(tx: Tx, orgId: string, projectId?: string): Promise<OpenFinding[]> {
  const { rows } = await sql<{ project_id: string; key: string; title: string; severity: string; person: string | null; person_index: string | null; screenshot: string | null; pr: string | null; plan_name: string; number: number; created_at: Date }>`
    WITH latest AS (
      SELECT DISTINCT ON (project_id, source) id, project_id, number, pull_request, plan_name, config_snapshot
      FROM (
        SELECT r.*, coalesce(${prSource}, concat('plan:', coalesce(r.plan_id::text, r.plan_name))) AS source
        FROM runs r
        WHERE r.org_id = ${orgId} ${projectId === undefined ? sql`` : sql`AND r.project_id = ${projectId}`} AND r.status IN ('succeeded', 'stopped_budget')
      ) r
      ORDER BY project_id, source, number DESC
    )
    SELECT l.project_id, f.key, f.title, f.severity, f.created_at, l.number, l.plan_name, l.pull_request->>'number' AS pr,
      who.name AS person, who.ord - 1 AS person_index,
      (SELECT a.id FROM artifacts a JOIN jobs j ON j.id = a.job_id WHERE a.run_id = f.run_id AND a.finding_key = f.key AND a.kind = 'screenshot' AND a.stored_at IS NOT NULL AND a.discarded_at IS NULL AND j.kind = 'role_session' ORDER BY a.created_at DESC LIMIT 1) AS screenshot
    FROM latest l
    JOIN findings f ON f.run_id = l.id
    LEFT JOIN LATERAL (SELECT p->>'name' AS name, ord FROM jsonb_array_elements(l.config_snapshot->'personas') WITH ORDINALITY AS e(p, ord) WHERE p->>'id' = f.persona_key LIMIT 1) who ON true
    WHERE f.org_id = ${orgId} AND f.kind = 'defect' AND f.verdict = 'confirmed' AND f.same_as IS NULL
      AND NOT EXISTS (SELECT 1 FROM finding_dismissals d WHERE d.run_id = f.run_id AND d.finding_key = f.key)
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.run_id = f.run_id AND j.finding_key = f.key AND j.kind = 'judge' AND j.requested_by IS NOT NULL AND j.status IN ('queued', 'leased'))
    ORDER BY ${SEVERITY_RANK}, f.created_at DESC, f.key
  `.execute(tx);
  return rows.map((r) => ({ projectId: r.project_id, key: r.key, title: r.title, severity: r.severity, person: r.person, personIndex: r.person_index === null ? null : Number(r.person_index), screenshot: r.screenshot, source: r.pr ? `PR #${r.pr}` : r.plan_name, runNumber: r.number, reportedAt: r.created_at }));
}

export async function projectPullRequests(tx: Tx, orgId: string, projectId: string, limit?: number): Promise<PullRequestLine[]> {
  const { rows } = await sql<{ id: string; number: string; title: string | null; url: string | null; pr_plan_id: string | null; pr_plan_version: string | null; plan_id: string | null; plan_name: string; plan_live: boolean }>`
    SELECT * FROM (
      SELECT DISTINCT ON (${prSource}) r.id, r.number AS run_number, r.pull_request->>'number' AS number, r.pull_request->>'title' AS title, r.pull_request->>'url' AS url,
        r.pr_plan->>'prPlanId' AS pr_plan_id, r.pr_plan->>'version' AS pr_plan_version, r.plan_id, r.plan_name,
        EXISTS (SELECT 1 FROM plans pl WHERE pl.id::text = r.pr_plan->>'prPlanId') AS plan_live
      FROM runs r
      WHERE r.org_id = ${orgId} AND r.project_id = ${projectId} AND r.pull_request->>'number' IS NOT NULL
      ORDER BY ${prSource}, r.number DESC
    ) latest
    ORDER BY run_number DESC
    ${limit === undefined ? sql`` : sql`LIMIT ${limit}`}
  `.execute(tx);
  const runs = await runLinesByIds(tx, orgId, rows.map((r) => r.id));
  return rows.map((r) => ({
    number: Number(r.number),
    title: r.title,
    url: r.url,
    plan: r.pr_plan_version ? { id: r.plan_live ? r.pr_plan_id : null, label: `v${r.pr_plan_version}`, ofPullRequest: true } : { id: r.plan_id, label: r.plan_name, ofPullRequest: false },
    run: runs.get(r.id)!,
  }));
}

export async function projectCounts(tx: Tx, orgId: string, projectId: string): Promise<{ runs: number; finished: number; pullRequests: number }> {
  const { rows } = await sql<{ runs: string; finished: string; prs: string }>`SELECT count(*) AS runs, count(*) FILTER (WHERE r.status IN ('succeeded', 'stopped_budget')) AS finished, count(DISTINCT ${prSource}) AS prs FROM runs r WHERE r.org_id = ${orgId} AND r.project_id = ${projectId}`.execute(tx);
  return { runs: Number(rows[0]?.runs ?? 0), finished: Number(rows[0]?.finished ?? 0), pullRequests: Number(rows[0]?.prs ?? 0) };
}

export interface GoingRun extends RunLine {
  inside: string[];
}

export async function goingRuns(tx: Tx, orgId: string, projectId?: string): Promise<GoingRun[]> {
  const { runs } = await workspaceRuns(tx, orgId, { ...(projectId === undefined ? {} : { projectId }), active: true, size: 10 });
  if (runs.length === 0) return [];
  const { rows } = await sql<{ run_id: string; name: string }>`
    SELECT j.run_id, p->>'name' AS name
    FROM jobs j
    JOIN runs r ON r.id = j.run_id
    JOIN LATERAL jsonb_array_elements(r.config_snapshot->'personas') p ON p->>'id' = j.persona_key
    WHERE j.org_id = ${orgId} AND j.run_id IN (${sql.join(runs.map((r) => r.id))}) AND j.kind = 'role_session' AND j.status = 'leased'
      AND NOT EXISTS (SELECT 1 FROM run_events e WHERE e.job_id = j.id AND e.type = 'standby')
    ORDER BY j.position
  `.execute(tx);
  return runs.map((run) => ({ ...run, inside: [...new Set(rows.filter((r) => r.run_id === run.id).map((r) => r.name))] }));
}
