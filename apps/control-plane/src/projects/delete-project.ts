import { sql } from "kysely";
import type { Tx } from "../db/tenancy.ts";
import { WINDOW_HOURS } from "../mcp/limits.ts";
import { ProjectNotFound } from "./projects.ts";

export class ProjectBusy extends Error {
  constructor(readonly run: { id: string; number: number }, readonly live: boolean) {
    super("a run of this project is still working");
  }
}

export async function deleteProject(tx: Tx, orgId: string, projectId: string): Promise<{ name: string }> {
  const project = await tx.selectFrom("projects").select("name").where("id", "=", projectId).where("org_id", "=", orgId).forUpdate().executeTakeFirst();
  if (!project) throw new ProjectNotFound();
  await tx.selectFrom("runs").select("id").where("project_id", "=", projectId).orderBy("id").forUpdate().execute();
  const busy = await tx
    .selectFrom("runs as r")
    .select(["r.id", "r.number", "r.status"])
    .where("r.project_id", "=", projectId)
    .where((eb) => eb.or([
      eb("r.status", "in", ["queued", "running"]),
      eb.exists(eb.selectFrom("jobs as j").select("j.id").whereRef("j.run_id", "=", "r.id").where("j.status", "=", "leased")),
    ]))
    .orderBy("r.number")
    .executeTakeFirst();
  if (busy) throw new ProjectBusy({ id: busy.id, number: busy.number }, busy.status === "queued" || busy.status === "running");
  await sql`
    insert into deleted_usage (org_id, day, runs, last_run_number)
    select org_id, (created_at at time zone 'UTC')::date, count(*)::int, max(number)
    from runs where project_id = ${projectId} and org_id = ${orgId} group by 1, 2
    on conflict (org_id, day) do update set runs = deleted_usage.runs + excluded.runs, last_run_number = greatest(deleted_usage.last_run_number, excluded.last_run_number)`.execute(tx);
  await sql`
    insert into deleted_usage (org_id, day, spent_usd)
    select u.org_id, (u.created_at at time zone 'UTC')::date, sum(u.cost_usd)
    from llm_usage u join runs r on r.id = u.run_id
    where r.project_id = ${projectId} and u.org_id = ${orgId} and u.paid_by = 'workspace' group by 1, 2
    on conflict (org_id, day) do update set spent_usd = deleted_usage.spent_usd + excluded.spent_usd`.execute(tx);
  await sql`delete from deleted_mcp_runs where org_id = ${orgId} and started_at < now() - ${sql.lit(`${WINDOW_HOURS} hours`)}::interval`.execute(tx);
  await sql`
    insert into deleted_mcp_runs (run_id, org_id, grant_id, started_at, held_usd)
    select r.id, r.org_id, g.id, r.created_at, case when r.token_cap is null then r.cost_usd else greatest(r.budget_usd, r.cost_usd) end
    from runs r join mcp_grants g on g.id::text = r.started_via ->> 'grant' and g.org_id = r.org_id
    where r.project_id = ${projectId} and r.org_id = ${orgId} and r.created_at > now() - ${sql.lit(`${WINDOW_HOURS} hours`)}::interval`.execute(tx);
  await sql`
    insert into files_to_remove (storage_key, org_id)
    select a.storage_key, a.org_id from artifacts a join runs r on r.id = a.run_id
    where r.project_id = ${projectId} and a.org_id = ${orgId}
    on conflict do nothing`.execute(tx);
  await tx.deleteFrom("projects").where("id", "=", projectId).where("org_id", "=", orgId).execute();
  return project;
}
