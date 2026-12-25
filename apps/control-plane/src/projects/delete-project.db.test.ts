import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ProjectConfigSchema } from "@usetrawler/protocol";
import { removeFilesOfDeletedProjects } from "../artifacts/cleanup.ts";
import type { ArtifactStore } from "../artifacts/store.ts";
import { asSystem, withOrg } from "../db/tenancy.ts";
import { testDb } from "../db/test-db.ts";
import { Keyring } from "../lib/secrets.ts";
import { monthSpent } from "../runs/limits.ts";
import { projectsCounted, runsToday } from "../runs/plans.ts";
import { claimJob, type JobAssignment } from "../runs/queue.ts";
import { cancelRun, firstRunOnUsLeft, startRun } from "../runs/runs.ts";
import { deleteProject, ProjectBusy } from "./delete-project.ts";
import { createProject, ProjectNotFound } from "./projects.ts";

const t = await testDb();
afterAll(() => t.drop());
const keys = new Keyring(randomBytes(32));
const config = ProjectConfigSchema.parse({
  name: "Acme", targetUrl: "https://app.acme.test/",
  personas: [{ id: "ana", name: "Ana", brief: "b", accountRef: "ana" }], goals: [{ id: "g", instruction: "Save an invoice." }],
  accounts: [{ ref: "ana", username: "ana@acme.test", password: "hunter22-secret" }],
});

beforeAll(async () => {
  for (const org of ["org-a", "org-b", "org-c", "org-d", "org-e"]) await sql`insert into organization (id, name, slug, "createdAt") values (${org}, ${org}, ${org}, now())`.execute(t.db);
});

const project = (org: string) => withOrg(t.db, org, (tx) => createProject(tx, org, config, keys));
const start = (org: string, id: string, paidBy: "workspace" | "trawler" = "workspace") =>
  withOrg(t.db, org, (tx) => startRun(tx, org, id, keys, { budgetUsd: 1, agentModel: "a", judgeModel: "j", maxSteps: 5, replaySteps: 5, createdBy: "u", paidBy }));
const remove = (org: string, id: string) => withOrg(t.db, org, (tx) => deleteProject(tx, org, id));
const finish = (runId: string) => asSystem(t.db, async (tx) => {
  await tx.updateTable("jobs").set({ status: "succeeded" }).where("run_id", "=", runId).execute();
  await tx.updateTable("runs").set({ status: "succeeded" }).where("id", "=", runId).execute();
});

async function spend(job: JobAssignment, org: string, usd: string, paidBy = "workspace") {
  await sql`insert into llm_usage (org_id, run_id, job_id, model, input_tokens, output_tokens, cost_usd, paid_by) values (${org}, ${job.runId}, ${job.jobId}, 'm', 1, 1, ${usd}, ${paidBy})`.execute(t.db);
}

async function capture(job: JobAssignment, org: string): Promise<string> {
  const { rows } = await sql<{ storage_key: string }>`
    insert into artifacts (id, org_id, run_id, job_id, kind, content_type, size_bytes, storage_key, stored_at)
    select k.id, ${org}, ${job.runId}::uuid, ${job.jobId}::uuid, 'screenshot', 'image/png', 10, ${`orgs/${org}/runs/${job.runId}/`} || k.id || '.png', now() from (select gen_random_uuid() as id) k returning storage_key`.execute(t.db);
  return rows[0]!.storage_key;
}

async function tablesWithProject(id: string, runId: string): Promise<string[]> {
  const { rows } = await sql<{ table_name: string; column_name: string }>`
    select table_name, column_name from information_schema.columns
    where table_schema = 'public' and udt_name = 'uuid' and column_name in ('project_id', 'result_project_id', 'run_id')`.execute(t.db);
  const left: string[] = [];
  for (const { table_name, column_name } of rows) {
    const value = column_name === "run_id" ? runId : id;
    const found = await sql<{ n: number }>`select count(*)::int as n from ${sql.id(table_name)} where ${sql.id(column_name)} = ${value}`.execute(t.db);
    if (found.rows[0]!.n > 0) left.push(`${table_name}.${column_name}`);
  }
  return left;
}

test("deleting a project removes every row that names it or its runs, and leaves other projects alone", async () => {
  const [gone, kept] = [await project("org-a"), await project("org-a")];
  const run = await start("org-a", gone);
  const job = (await claimJob(t.db, keys))!;
  await spend(job, "org-a", "0.25");
  await capture(job, "org-a");
  await finish(run.id);
  expect(await tablesWithProject(gone, run.id)).toEqual(expect.arrayContaining(["runs.project_id", "personas.project_id", "target_accounts.project_id", "jobs.run_id", "llm_usage.run_id", "artifacts.run_id"]));

  expect(await remove("org-a", gone)).toEqual({ name: "Acme" });

  expect(await tablesWithProject(gone, run.id)).toEqual([]);
  expect(await withOrg(t.db, "org-a", (tx) => projectsCounted(tx, "org-a"))).toBe(1);
  await expect(remove("org-a", gone)).rejects.toThrow(ProjectNotFound);
  expect(await remove("org-a", kept)).toEqual({ name: "Acme" });
});

test("another workspace cannot delete the project", async () => {
  const id = await project("org-a");
  await expect(remove("org-b", id)).rejects.toThrow(ProjectNotFound);
  await expect(asSystem(t.db, (tx) => deleteProject(tx, "org-b", id))).rejects.toThrow(ProjectNotFound);
  await remove("org-a", id);
});

test("a project whose run is going, or still holds a runner, is not deleted", async () => {
  const id = await project("org-b");
  const run = await start("org-b", id);
  await expect(remove("org-b", id)).rejects.toMatchObject({ run: { number: run.number }, live: true });
  await claimJob(t.db, keys);
  await withOrg(t.db, "org-b", (tx) => cancelRun(tx, "org-b", run.id));
  await asSystem(t.db, (tx) => tx.updateTable("jobs").set({ status: "leased" }).where("run_id", "=", run.id).execute());
  const err = await remove("org-b", id).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ProjectBusy);
  expect(err).toMatchObject({ live: false });
  await finish(run.id);
  await remove("org-b", id);
});

test("runs, spend and run numbers of a deleted project still count, so deleting does not reset a limit or reuse a link", async () => {
  const id = await project("org-c");
  const run = await start("org-c", id);
  const job = (await claimJob(t.db, keys))!;
  await spend(job, "org-c", "0.40");
  await spend(job, "org-c", "0.30", "trawler");
  await finish(run.id);
  const counted = () => withOrg(t.db, "org-c", async (tx) => ({ runs: await runsToday(tx, "org-c"), spent: await monthSpent(tx, "org-c") }));
  const before = await counted();
  expect(before).toEqual({ runs: 1, spent: 0.4 });

  await remove("org-c", id);
  expect(await counted()).toEqual(before);

  const next = await project("org-c");
  const second = await start("org-c", next);
  expect(second.number).toBe(run.number + 1);
  await finish(second.id);
  await remove("org-c", next);
  expect(await counted()).toEqual({ runs: 2, spent: 0.4 });
  expect(await withOrg(t.db, "org-a", (tx) => tx.selectFrom("deleted_usage").select("org_id").where("org_id", "=", "org-c").execute())).toEqual([]);
});

test("usage from an earlier day or month of a deleted project does not count towards today", async () => {
  const id = await project("org-c");
  const run = await start("org-c", id);
  const job = (await claimJob(t.db, keys))!;
  await spend(job, "org-c", "5");
  await finish(run.id);
  await sql`update runs set created_at = now() - interval '40 days' where id = ${run.id}`.execute(t.db);
  await sql`update llm_usage set created_at = now() - interval '40 days' where run_id = ${run.id}`.execute(t.db);
  const counted = () => withOrg(t.db, "org-c", async (tx) => [await runsToday(tx, "org-c"), await monthSpent(tx, "org-c")]);
  const before = await counted();
  await remove("org-c", id);
  expect(await counted()).toEqual(before);
});

test("the first run on Trawler stays used after its project is deleted", async () => {
  const id = await project("org-d");
  const run = await start("org-d", id, "trawler");
  await finish(run.id);
  await remove("org-d", id);
  expect(await withOrg(t.db, "org-d", (tx) => firstRunOnUsLeft(tx, "org-d"))).toBe(false);
});

test("the screen captures leave the bucket after the grace period; a file that fails stays queued for the next hour", async () => {
  const id = await project("org-e");
  const run = await start("org-e", id);
  const job = (await claimJob(t.db, keys))!;
  const files = [await capture(job, "org-e"), await capture(job, "org-e")].sort();
  await finish(run.id);
  await remove("org-e", id);
  const removed: string[] = [];
  let broken: string | null = files[0]!;
  const store = { remove: async (key: string) => { if (key === broken) throw new Error("the bucket is unavailable"); removed.push(key); } } as unknown as ArtifactStore;
  const mine = () => removed.filter((key) => key.startsWith("orgs/org-e/")).sort();

  await removeFilesOfDeletedProjects(t.db, store);
  expect(mine()).toEqual([]);
  await sql`update files_to_remove set queued_at = now() - interval '1 hour'`.execute(t.db);
  await removeFilesOfDeletedProjects(t.db, store, { batch: 1 });
  expect(mine()).toEqual([files[1]]);
  broken = null;
  await removeFilesOfDeletedProjects(t.db, store);
  expect(mine()).toEqual(files);
  expect(await asSystem(t.db, (tx) => tx.selectFrom("files_to_remove").selectAll().execute())).toEqual([]);
});
