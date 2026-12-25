import { sql } from "kysely";
import type { Tx } from "../db/tenancy.ts";
import { originOf, viaOf, type RunOrigin, type ShownVia } from "../runs/via.ts";

export const RUNS_PER_PAGE = 50;

export interface RunLine {
  id: string;
  number: number;
  status: string;
  createdAt: Date;
  costUsd: number;
  tokenCap: number | null;
  tokensUsed: number;
  confirmed: number;
  unchecked: boolean;
  goalsReached: number;
  goalsChecked: number;
  goalsTotal: number;
  projectId: string;
  projectName: string;
  projectSite: string | null;
  planName: string | null;
  savedPlan?: { name: string; title: string | null };
  startedVia: ShownVia | null;
  origin: RunOrigin;
}

export type RunFilter = "all" | "completed" | "attention";

const FILTER_STATUSES: Record<Exclude<RunFilter, "all">, string[]> = { completed: ["succeeded"], attention: ["stopped_budget", "failed", "cancelled"] };

export interface ProjectLine {
  id: string;
  name: string;
  targetUrl: string;
  site: string | null;
  lastRun: RunLine | null;
}

export interface NavProject {
  id: string;
  name: string;
  address: string;
  live?: boolean;
}

export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

function namesUsed(projects: Array<{ name: string }>): Map<string, number> {
  const named = new Map<string, number>();
  for (const p of projects) named.set(p.name, (named.get(p.name) ?? 0) + 1);
  return named;
}

const siteOf = (url: string) => (URL.canParse(url) ? `${new URL(url).host}${new URL(url).pathname.replace(/\/+$/, "")}` : url);

const startedBy = (origin: RunOrigin) => ({
  mcp: sql<boolean>`(r.started_via IS NOT NULL OR r.created_by LIKE 'mcp:%')`,
  api: sql<boolean>`(r.started_via IS NULL AND r.created_by LIKE 'api-token:%')`,
  app: sql<boolean>`(r.started_via IS NULL AND r.created_by NOT LIKE 'api-token:%' AND r.created_by NOT LIKE 'mcp:%')`,
})[origin];

function runLines(tx: Tx, orgId: string) {
  return tx
    .selectFrom("runs as r")
    .innerJoin("projects as p", "p.id", "r.project_id")
    .where("r.org_id", "=", orgId)
    .select((eb) => [
      "r.id", "r.number", "r.status", "r.cancel_reason", "r.created_at", "r.cost_usd", "r.token_cap", "r.tokens_used", "r.project_id", "r.plan_name", "r.created_by", "r.started_via", "p.name as project_name", "p.target_url as project_url",
      sql<string | null>`CASE WHEN r.pr_plan->>'mode' = 'both' AND r.pr_plan->>'version' IS NOT NULL AND r.pull_request->>'number' IS NOT NULL
        THEN concat('PR #', r.pull_request->>'number', ' v', r.pr_plan->>'version') ELSE r.plan_name END`.as("saved_plan_name"),
      sql<string | null>`CASE WHEN r.pr_plan->>'version' IS NOT NULL THEN r.pull_request->>'title' END`.as("plan_title"),
      sql<boolean>`r.plan_id IS NULL OR (SELECT count(*) FROM plans pl WHERE pl.project_id = r.project_id AND pl.kind = 'standard') > 1 OR EXISTS (SELECT 1 FROM plans pl WHERE pl.id = r.plan_id AND pl.kind = 'pull_request')`.as("plan_shown"),
      eb.exists(eb.selectFrom("projects as twin").select("twin.id").whereRef("twin.org_id", "=", "p.org_id").whereRef("twin.name", "=", "p.name").whereRef("twin.id", "<>", "p.id")).as("name_shared"),
      eb.selectFrom("findings as f").select((f) => f.fn.countAll<string>().as("n")).whereRef("f.run_id", "=", "r.id").where("f.kind", "=", "defect").where("f.verdict", "=", "confirmed").where("f.same_as", "is", null)
        .where((f) => f.not(f.exists(f.selectFrom("finding_dismissals as d").select("d.run_id").whereRef("d.run_id", "=", "f.run_id").whereRef("d.finding_key", "=", "f.key"))))
        .where((f) => f.not(f.exists(f.selectFrom("jobs as j").select("j.id").whereRef("j.run_id", "=", "f.run_id").whereRef("j.finding_key", "=", "f.key").where("j.kind", "=", "judge").where("j.requested_by", "is not", null).where("j.status", "in", ["queued", "leased"]))))
        .as("confirmed"),
      sql<boolean>`EXISTS (SELECT 1 FROM findings f WHERE f.run_id = r.id AND f.kind = 'defect' AND (f.filed_as IS NULL OR f.verdict = 'confirmed') AND f.same_as IS NULL AND NOT EXISTS (SELECT 1 FROM finding_dismissals d WHERE d.run_id = f.run_id AND d.finding_key = f.key)) AND NOT EXISTS (SELECT 1 FROM findings f WHERE f.run_id = r.id AND f.kind = 'defect' AND (f.filed_as IS NULL OR f.verdict = 'confirmed') AND f.same_as IS NULL AND NOT EXISTS (SELECT 1 FROM finding_dismissals d WHERE d.run_id = f.run_id AND d.finding_key = f.key) AND NOT (EXISTS (SELECT 1 FROM jobs j WHERE j.run_id = r.id AND j.finding_key = f.key AND j.kind = 'replay' AND j.status = 'failed') AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.run_id = r.id AND j.finding_key = f.key AND j.kind = 'judge')))`.as("unchecked"),
      eb.selectFrom("goal_outcomes as g").select((g) => g.fn.countAll<string>().as("n")).whereRef("g.run_id", "=", "r.id").where("g.status", "=", "reached").as("goals_reached"),
      eb.selectFrom("goal_outcomes as g").select((g) => g.fn.countAll<string>().as("n")).whereRef("g.run_id", "=", "r.id").where((g) => g.or([g("g.status", "=", "reached"), g.and([g("g.status", "=", "failed"), g("g.blocked_by", "=", "product")])])).as("goals_checked"),
      sql<number>`(SELECT count(*) FROM jsonb_array_elements(r.config_snapshot -> 'personas') p JOIN jsonb_array_elements(r.config_snapshot -> 'goals') g ON g ->> 'personaId' IS NULL OR g ->> 'personaId' = p ->> 'id')`.as("goals_total"),
    ]);
}

type RunRow = Awaited<ReturnType<ReturnType<typeof runLines>["execute"]>>[number];

function toLine(r: RunRow): RunLine {
  return {
    id: r.id, number: r.number, status: r.cancel_reason === "nothing_to_test" ? "skipped" : r.status, createdAt: r.created_at,
    costUsd: Number(r.cost_usd), tokenCap: r.token_cap === null ? null : Number(r.token_cap), tokensUsed: Number(r.tokens_used),
    confirmed: Number(r.confirmed ?? 0), unchecked: !!r.unchecked, goalsReached: Number(r.goals_reached ?? 0), goalsChecked: Number(r.goals_checked ?? 0), goalsTotal: Number(r.goals_total ?? 0),
    projectId: r.project_id, projectName: r.project_name, projectSite: r.name_shared ? siteOf(r.project_url) : null, planName: r.plan_shown ? r.plan_name : null,
    ...(r.saved_plan_name ? { savedPlan: { name: r.saved_plan_name, title: r.plan_title } } : {}),
    startedVia: viaOf(r.started_via), origin: originOf(r.created_by, r.started_via),
  };
}

export async function workspaceProjects(tx: Tx, orgId: string): Promise<ProjectLine[]> {
  const projects = await tx
    .selectFrom("projects as p")
    .where("p.org_id", "=", orgId)
    .select((eb) => [
      "p.id", "p.name", "p.target_url", "p.created_at",
      eb.selectFrom("runs as r").select((r) => r.fn.max("r.number").as("n")).whereRef("r.project_id", "=", "p.id").as("last_number"),
    ])
    .execute();
  const numbers = projects.flatMap((p) => (p.last_number === null ? [] : [p.last_number]));
  const lastRuns = numbers.length ? (await runLines(tx, orgId).where("r.number", "in", numbers).execute()).map((r) => [r.project_id, toLine(r)] as const) : [];
  const lastRun = new Map(lastRuns);
  const named = namesUsed(projects);
  return projects
    .map((p) => ({ line: { id: p.id, name: p.name, targetUrl: p.target_url, site: named.get(p.name)! > 1 ? siteOf(p.target_url) : null, lastRun: lastRun.get(p.id) ?? null }, active: (lastRun.get(p.id)?.createdAt ?? p.created_at).getTime() }))
    .sort((a, b) => b.active - a.active || a.line.id.localeCompare(b.line.id))
    .map((p) => p.line);
}

export async function projectHead(tx: Tx, orgId: string, projectId: string) {
  const project = await tx.selectFrom("projects").select(["id", "name", "target_url"]).where("id", "=", projectId).where("org_id", "=", orgId).executeTakeFirst();
  return project ? { id: project.id, name: project.name, targetUrl: project.target_url } : null;
}

export async function runHead(tx: Tx, orgId: string, runId: string) {
  const run = await tx.selectFrom("runs as r").innerJoin("projects as p", "p.id", "r.project_id").select(["r.number", "p.name"]).where("r.id", "=", runId).where("r.org_id", "=", orgId).executeTakeFirst();
  return run ? { number: run.number, projectName: run.name } : null;
}

const planScope = (planId: string) => sql<boolean>`(r.plan_id = ${planId} OR r.pr_plan->>'prPlanId' = ${planId})`;

export async function workspaceRuns(tx: Tx, orgId: string, options: { projectId?: string; planId?: string; archivedPlan?: boolean; active?: boolean; show?: RunFilter; origin?: RunOrigin; before?: number; size?: number } = {}) {
  const size = options.size ?? RUNS_PER_PAGE;
  const show = options.show ?? "all";
  let query = runLines(tx, orgId).orderBy("r.number", "desc").limit(size + 1);
  if (options.projectId !== undefined) query = query.where("r.project_id", "=", options.projectId);
  if (options.planId !== undefined) {
    const planId = options.planId;
    query = options.archivedPlan
      ? query.where(planScope(planId))
      : query.where("r.plan_id", "=", planId);
  }
  if (options.active) query = query.where("r.status", "in", ["queued", "running"]);
  if (options.origin) query = query.where(startedBy(options.origin));
  if (show !== "all") query = query.where("r.status", "in", FILTER_STATUSES[show]);
  if (show === "attention") query = query.where(sql<boolean>`r.cancel_reason IS DISTINCT FROM 'nothing_to_test'`);
  if (options.before !== undefined) query = query.where("r.number", "<", options.before);
  const rows = await query.execute();
  const runs = rows.slice(0, size).map(toLine);
  return { runs, olderThan: rows.length > size ? runs.at(-1)!.number : null };
}

export async function runCounts(tx: Tx, orgId: string, projectId?: string, planId?: string, origin?: RunOrigin, archivedPlan = false): Promise<Record<RunFilter, number>> {
  let query = tx
    .selectFrom("runs as r")
    .where("r.org_id", "=", orgId)
    .select([
      sql<string>`count(*)`.as("all"),
      sql<string>`count(*) filter (where r.status in (${sql.join(FILTER_STATUSES.completed)}))`.as("completed"),
      sql<string>`count(*) filter (where r.status in (${sql.join(FILTER_STATUSES.attention)}) and r.cancel_reason is distinct from 'nothing_to_test')`.as("attention"),
    ]);
  if (projectId !== undefined) query = query.where("r.project_id", "=", projectId);
  if (planId !== undefined) query = archivedPlan ? query.where(planScope(planId)) : query.where("r.plan_id", "=", planId);
  if (origin) query = query.where(startedBy(origin));
  const counts = await query.executeTakeFirstOrThrow();
  return { all: Number(counts.all), completed: Number(counts.completed), attention: Number(counts.attention) };
}

export async function workspaceNav(tx: Tx, orgId: string): Promise<{ projects: NavProject[] }> {
  const projects = await tx
    .selectFrom("projects as p")
    .where("p.org_id", "=", orgId)
    .select((eb) => [
      "p.id", "p.name", "p.target_url",
      eb.exists(eb.selectFrom("runs as r").select("r.id").whereRef("r.project_id", "=", "p.id").where("r.status", "in", ["queued", "running"])).as("live"),
    ])
    .execute();
  const named = namesUsed(projects);
  return {
    projects: projects
      .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.target_url.localeCompare(b.target_url) || a.id.localeCompare(b.id))
      .map((p) => ({ id: p.id, name: p.name, address: named.get(p.name)! > 1 ? siteOf(p.target_url) : hostOf(p.target_url), ...(p.live ? { live: true } : {}) })),
  };
}

export async function mostRecentProject(tx: Tx, orgId: string): Promise<string | null> {
  const projects = await tx
    .selectFrom("projects as p")
    .where("p.org_id", "=", orgId)
    .select((eb) => ["p.id", "p.created_at", eb.selectFrom("runs as r").select((r) => r.fn.max("r.created_at").as("at")).whereRef("r.project_id", "=", "p.id").as("last_run_at")])
    .execute();
  const active = (p: (typeof projects)[number]) => (p.last_run_at ? new Date(p.last_run_at) : p.created_at).getTime();
  return projects.sort((a, b) => active(b) - active(a) || a.id.localeCompare(b.id))[0]?.id ?? null;
}

export async function testingConfirmedAt(tx: Tx, orgId: string, projectId: string): Promise<Date | null> {
  const row = await tx.selectFrom("projects").select("testing_confirmed_at").where("org_id", "=", orgId).where("id", "=", projectId).executeTakeFirst();
  return row?.testing_confirmed_at ?? null;
}

export async function projectAuthorised(tx: Tx, orgId: string, projectId: string): Promise<boolean> {
  return (await testingConfirmedAt(tx, orgId, projectId)) !== null || (await projectRunCount(tx, orgId, projectId)) > 0;
}

export async function confirmTesting(tx: Tx, orgId: string, projectId: string, userId: string): Promise<boolean> {
  const updated = await tx.updateTable("projects").set({ testing_confirmed_at: new Date(), testing_confirmed_by: userId }).where("org_id", "=", orgId).where("id", "=", projectId).where("testing_confirmed_at", "is", null).returning("id").executeTakeFirst();
  return Boolean(updated) || (await testingConfirmedAt(tx, orgId, projectId)) !== null;
}

export async function projectRunCount(tx: Tx, orgId: string, projectId: string): Promise<number> {
  const { n } = await tx.selectFrom("runs").select((eb) => eb.fn.countAll<string>().as("n")).where("org_id", "=", orgId).where("project_id", "=", projectId).executeTakeFirstOrThrow();
  return Number(n);
}

export async function runLinesByIds(tx: Tx, orgId: string, ids: string[]): Promise<Map<string, RunLine>> {
  if (ids.length === 0) return new Map();
  const rows = await runLines(tx, orgId).where("r.id", "in", ids).execute();
  return new Map(rows.map((r) => [r.id, toLine(r)]));
}
