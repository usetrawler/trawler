import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ProjectConfigSchema } from "@usetrawler/protocol";
import { asSystem, withOrg } from "../db/tenancy.ts";
import { testDb } from "../db/test-db.ts";
import { Keyring } from "../lib/secrets.ts";
import { runView } from "../runs/report.ts";
import { runIdByNumber, runSummary, startRun } from "../runs/runs.ts";
import { mostRecentProject, projectHead, projectRunCount, runCounts, runHead, workspaceNav, workspaceProjects, workspaceRuns } from "./overview.ts";
import { createPlan, createProject, listPlans, removePlan, renamePlan, replacePlan } from "./projects.ts";

const t = await testDb();
afterAll(() => t.drop());
const keys = new Keyring(randomBytes(32));
const config = ProjectConfigSchema.parse({
  name: "Acme", targetUrl: "https://app.acme.test/",
  personas: [{ id: "ana", name: "Ana", brief: "b" }, { id: "lee", name: "Lee", brief: "b" }],
  goals: [{ id: "sign-in", instruction: "Get in." }, { id: "invoice", instruction: "Send an invoice." }, { id: "export", instruction: "Export a year." }],
});
const options = { budgetUsd: 2, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 30, replaySteps: 20, createdBy: "u1" };
const ConfigNamed = (name: string) => ProjectConfigSchema.parse({ ...config, name, targetUrl: `https://${name.toLowerCase()}.acme.test/` });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

let acme = "";
let beta = "";
let empty = "";
let fresh = "";
let foreign = "";
type Seeded = { id: string; number: number };
let failed: Seeded;
let capped: Seeded;
let cancelled: Seeded;
let latest: Seeded;
let live: Seeded;
let waiting: Seeded;
let theirs: Seeded;
const nothing = { runs: [], olderThan: null };
const noCounts = { all: 0, completed: 0, attention: 0 };

type Finding = { kind: "defect" | "friction"; verdict: "confirmed" | "refuted" | "inconclusive" | null; filedAs?: "friction" };

async function seedRun(orgId: string, projectId: string, at: Date, set: { status: string; cost: number; tokenCap?: number; tokensUsed?: number }, findings: Finding[], reached: number, failedGoals: number) {
  const run = await withOrg(t.db, orgId, (tx) => startRun(tx, orgId, projectId, keys, options));
  await asSystem(t.db, async (tx) => {
    await tx.updateTable("runs").set({ status: set.status, cost_usd: set.cost, created_at: at, token_cap: set.tokenCap ?? null, tokens_used: set.tokensUsed ?? 0 }).where("id", "=", run.id).execute();
    await tx.updateTable("jobs").set({ status: "cancelled" }).where("run_id", "=", run.id).execute();
    const job = await tx.selectFrom("jobs").select("id").where("run_id", "=", run.id).where("persona_key", "=", "ana").executeTakeFirstOrThrow();
    if (findings.length) {
      await tx.insertInto("findings").values(findings.map((f, i) => ({
        org_id: orgId, run_id: run.id, job_id: job.id, key: `ana:f${i}`, persona_key: "ana", kind: f.kind, goal: "sign-in",
        title: `Finding ${i}`, observed: "o", reproduction: JSON.stringify(["Open /", "Click Save"]), severity: "high", verdict: f.verdict, filed_as: f.filedAs ?? null,
      }))).execute();
    }
    const outcomes = [...Array(reached).fill("reached"), ...Array(failedGoals).fill("failed")] as string[];
    const slots = config.personas.flatMap((p) => config.goals.map((g) => [p.id, g.id] as const));
    if (outcomes.length) {
      await tx.insertInto("goal_outcomes").values(outcomes.map((status, i) => ({ org_id: orgId, run_id: run.id, persona_key: slots[i]![0], goal: slots[i]![1], status }))).execute();
    }
  });
  return run;
}

const project = (orgId: string, name: string, targetUrl: string) => withOrg(t.db, orgId, (tx) => createProject(tx, orgId, { ...config, name, targetUrl }, keys));

beforeAll(async () => {
  for (const org of ["org-a", "org-b", "org-c", "org-d", "org-e"]) await sql`insert into organization (id, name, slug, "createdAt") values (${org}, ${org}, ${org}, now())`.execute(t.db);
  acme = await project("org-a", "Acme", "https://app.acme.test/");
  empty = await project("org-a", "Empty", "https://empty.acme.test/");
  fresh = await project("org-a", "Fresh", "https://fresh.acme.test/");
  beta = await project("org-a", "Beta", "https://beta.acme.test/");
  foreign = await project("org-b", "Acme", "https://app.globex.test/");
  await asSystem(t.db, (tx) => tx.updateTable("projects").set({ created_at: hoursAgo(100) }).where("id", "=", acme).execute());
  await asSystem(t.db, (tx) => tx.updateTable("projects").set({ created_at: hoursAgo(12) }).where("id", "=", empty).execute());
  await asSystem(t.db, (tx) => tx.updateTable("projects").set({ created_at: hoursAgo(1) }).where("id", "=", fresh).execute());
  await asSystem(t.db, (tx) => tx.updateTable("projects").set({ created_at: hoursAgo(30) }).where("id", "=", beta).execute());

  failed = await seedRun("org-a", acme, hoursAgo(72), { status: "failed", cost: 0.1 }, [], 0, 0);
  capped = await seedRun("org-a", acme, hoursAgo(48), { status: "stopped_budget", cost: 2, tokenCap: 100_000, tokensUsed: 120_000 }, [
    { kind: "defect", verdict: "confirmed" }, { kind: "defect", verdict: "refuted" }, { kind: "defect", verdict: "inconclusive" }, { kind: "defect", verdict: null }, { kind: "friction", verdict: null },
  ], 2, 1);
  cancelled = await seedRun("org-a", beta, hoursAgo(24), { status: "cancelled", cost: 0.05 }, [], 0, 0);
  latest = await seedRun("org-a", acme, hoursAgo(6), { status: "succeeded", cost: 0.35 }, [
    { kind: "defect", verdict: "confirmed" }, { kind: "defect", verdict: "confirmed" }, { kind: "friction", verdict: null },
  ], 4, 2);
  live = await seedRun("org-a", acme, hoursAgo(2), { status: "running", cost: 0.02 }, [], 0, 0);
  waiting = await seedRun("org-a", beta, hoursAgo(1.5), { status: "queued", cost: 0 }, [], 0, 0);
  theirs = await seedRun("org-b", foreign, hoursAgo(1), { status: "succeeded", cost: 1 }, [{ kind: "defect", verdict: "confirmed" }], 6, 0);
});

test("the home page lists every project of the workspace, the most recently active first, with its last run", async () => {
  const projects = await withOrg(t.db, "org-a", (tx) => workspaceProjects(tx, "org-a"));
  expect(projects.map((p) => p.name)).toEqual(["Fresh", "Beta", "Acme", "Empty"]);
  expect(projects[3]).toEqual({ id: empty, name: "Empty", targetUrl: "https://empty.acme.test/", site: null, lastRun: null });
  expect(projects[2]).toMatchObject({ id: acme, targetUrl: "https://app.acme.test/" });
  expect(projects[2]!.lastRun).toEqual({
    id: live.id, number: live.number, status: "running", createdAt: expect.any(Date),
    costUsd: 0.02, tokenCap: null, tokensUsed: 0, confirmed: 0, unchecked: false, goalsReached: 0, goalsChecked: 0, goalsTotal: 6, projectId: acme, projectName: "Acme", projectSite: null, planName: null, savedPlan: { name: "Plan 1", title: null }, startedVia: null, origin: "app",
  });
  expect(projects[1]!.lastRun).toMatchObject({ id: waiting.id, status: "queued", projectName: "Beta" });
});

test("the workspace's runs are newest first across its projects, each with its project, status, confirmed defects, goals, cost and date", async () => {
  const history = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a"));
  expect(history.runs.map((r) => r.id)).toEqual([waiting.id, live.id, latest.id, cancelled.id, capped.id, failed.id]);
  expect(history.runs[4]).toEqual({
    id: capped.id, number: capped.number, status: "stopped_budget", createdAt: expect.any(Date),
    costUsd: 2, tokenCap: 100_000, tokensUsed: 120_000, confirmed: 1, unchecked: false, goalsReached: 2, goalsChecked: 2, goalsTotal: 6, projectId: acme, projectName: "Acme", projectSite: null, planName: null, savedPlan: { name: "Plan 1", title: null }, startedVia: null, origin: "app",
  });
  expect(history.runs[3]).toMatchObject({ status: "cancelled", projectId: beta, projectName: "Beta" });
  expect(history.runs[5]).toMatchObject({ status: "failed", confirmed: 0, unchecked: false, goalsReached: 0, goalsTotal: 6, costUsd: 0.1 });
  expect(Math.abs(history.runs[5]!.createdAt.getTime() - hoursAgo(72).getTime())).toBeLessThan(60_000);
  expect(history.olderThan).toBeNull();
});

test("the filters show the completed runs or the runs that need attention, and the counts cover every filter", async () => {
  const completed = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { show: "completed" }));
  expect(completed.runs.map((r) => r.id)).toEqual([latest.id]);
  const attention = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { show: "attention" }));
  expect(attention.runs.map((r) => r.id)).toEqual([cancelled.id, capped.id, failed.id]);
  expect(await withOrg(t.db, "org-a", (tx) => runCounts(tx, "org-a"))).toEqual({ all: 6, completed: 1, attention: 3 });
});

test("the history pages through every run, also inside a filter", async () => {
  const page = (options: { show?: "attention"; before?: number }) => withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { size: 2, ...options }));
  const first = await page({});
  expect(first.runs.map((r) => r.id)).toEqual([waiting.id, live.id]);
  expect(first.olderThan).toBe(live.number);
  const second = await page({ before: first.olderThan! });
  expect(second.runs.map((r) => r.id)).toEqual([latest.id, cancelled.id]);
  expect(second.olderThan).toBe(cancelled.number);
  const third = await page({ before: second.olderThan! });
  expect(third.runs.map((r) => r.id)).toEqual([capped.id, failed.id]);
  expect(third.olderThan).toBeNull();
  const exact = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { size: 6 }));
  expect(exact.runs).toHaveLength(6);
  expect(exact.olderThan).toBeNull();
  const attention = await page({ show: "attention" });
  expect(attention.runs.map((r) => r.id)).toEqual([cancelled.id, capped.id]);
  expect(attention.olderThan).toBe(capped.number);
  const rest = await page({ show: "attention", before: attention.olderThan! });
  expect(rest.runs.map((r) => r.id)).toEqual([failed.id]);
  expect(rest.olderThan).toBeNull();
});

test("a project's runs are the same history narrowed to that project, with the project's own counts", async () => {
  const history = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { projectId: beta }));
  expect(history.runs.map((r) => r.id)).toEqual([waiting.id, cancelled.id]);
  expect(await withOrg(t.db, "org-a", (tx) => runCounts(tx, "org-a", beta))).toEqual({ all: 2, completed: 0, attention: 1 });
  const attention = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a", { projectId: acme, show: "attention" }));
  expect(attention.runs.map((r) => r.id)).toEqual([capped.id, failed.id]);
  expect(await withOrg(t.db, "org-a", (tx) => projectHead(tx, "org-a", beta))).toEqual({ id: beta, name: "Beta", targetUrl: "https://beta.acme.test/" });
});

test("the navigation lists the workspace's projects by name, so they keep their place when a run starts, and marks those with a run queued or live", async () => {
  expect(await withOrg(t.db, "org-a", (tx) => workspaceNav(tx, "org-a"))).toEqual({
    projects: [{ id: acme, name: "Acme", address: "app.acme.test", live: true }, { id: beta, name: "Beta", address: "beta.acme.test", live: true }, { id: empty, name: "Empty", address: "empty.acme.test" }, { id: fresh, name: "Fresh", address: "fresh.acme.test" }],
  });
});

test("the most recently active project is the one with the latest run, or the newest project without runs", async () => {
  expect(await withOrg(t.db, "org-a", (tx) => mostRecentProject(tx, "org-a"))).toBe(fresh);
  expect(await withOrg(t.db, "org-none", (tx) => mostRecentProject(tx, "org-none"))).toBeNull();
  const older = await project("org-e", "Older", "https://older.test/");
  const newer = await project("org-e", "Newer", "https://newer.test/");
  expect(await withOrg(t.db, "org-e", (tx) => mostRecentProject(tx, "org-e"))).toBe(newer);
  await seedRun("org-e", older, new Date(Date.now() + 60_000), { status: "succeeded", cost: 0.1 }, [], 0, 0);
  expect(await withOrg(t.db, "org-e", (tx) => mostRecentProject(tx, "org-e"))).toBe(older);
});

test("projects that share a name are told apart by their product's host, in the navigation and in the runs", async () => {
  const staging = await project("org-d", "Shop", "https://staging.shop.test/");
  const preview = await project("org-d", "Shop", "https://pr-9.preview.shop.test/checkout");
  const solo = await project("org-d", "Solo", "https://solo.test/app");
  for (const id of [staging, preview, solo]) await seedRun("org-d", id, hoursAgo(1), { status: "succeeded", cost: 0.1 }, [], 0, 0);
  const runs = await withOrg(t.db, "org-d", (tx) => workspaceRuns(tx, "org-d"));
  expect(Object.fromEntries(runs.runs.map((r) => [r.projectId, r.projectSite]))).toEqual({ [staging]: "staging.shop.test", [preview]: "pr-9.preview.shop.test/checkout", [solo]: null });
  const nav = await withOrg(t.db, "org-d", (tx) => workspaceNav(tx, "org-d"));
  expect(Object.fromEntries(nav.projects.map((p) => [p.id, p.address]))).toEqual({ [staging]: "staging.shop.test", [preview]: "pr-9.preview.shop.test/checkout", [solo]: "solo.test" });
  const heroes = await withOrg(t.db, "org-d", (tx) => workspaceProjects(tx, "org-d"));
  expect(Object.fromEntries(heroes.map((p) => [p.id, p.site]))).toEqual({ [staging]: "staging.shop.test", [preview]: "pr-9.preview.shop.test/checkout", [solo]: null });
});

test("a defect being judged again counts as confirmed only once its judge has finished, as on the run page", async () => {
  const judging = await project("org-c", "Judging", "https://judging.test/");
  const run = await seedRun("org-c", judging, hoursAgo(3), { status: "succeeded", cost: 0.1 }, [{ kind: "defect", verdict: "confirmed" }, { kind: "defect", verdict: "confirmed" }], 0, 0);
  await asSystem(t.db, (tx) => tx.insertInto("jobs").values({ org_id: "org-c", run_id: run.id, kind: "judge", position: 10, finding_key: "ana:f0", requested_by: "u1", status: "leased" }).execute());
  const counts = async () => ({
    history: (await withOrg(t.db, "org-c", (tx) => workspaceRuns(tx, "org-c", { projectId: judging }))).runs[0]!.confirmed,
    runPage: runView((await withOrg(t.db, "org-c", (tx) => runSummary(tx, "org-c", run.id)))!).report.confirmed.length,
  });
  expect(await counts()).toEqual({ history: 1, runPage: 1 });
  await asSystem(t.db, (tx) => tx.updateTable("jobs").set({ status: "succeeded" }).where("run_id", "=", run.id).where("kind", "=", "judge").execute());
  expect(await counts()).toEqual({ history: 2, runPage: 2 });
});

test("a defect confirmed by its first judge counts at once, while that judge is still reporting, as on the run page", async () => {
  const judged = await project("org-c", "First judge", "https://first-judge.test/");
  const run = await seedRun("org-c", judged, hoursAgo(2), { status: "running", cost: 0.1 }, [{ kind: "defect", verdict: "confirmed" }], 0, 0);
  await asSystem(t.db, (tx) => tx.insertInto("jobs").values({ org_id: "org-c", run_id: run.id, kind: "judge", position: 10, finding_key: "ana:f0", status: "leased" }).execute());
  const history = (await withOrg(t.db, "org-c", (tx) => workspaceRuns(tx, "org-c", { projectId: judged }))).runs[0]!.confirmed;
  const runPage = runView((await withOrg(t.db, "org-c", (tx) => runSummary(tx, "org-c", run.id)))!).report.confirmed.length;
  expect({ history, runPage }).toEqual({ history: 1, runPage: 1 });
});

test("a run whose reported defects could not be replayed is not called unchecked when friction its people filed was confirmed, as on the run page", async () => {
  const mixed = await project("org-d", "Mixed", "https://mixed.test/");
  const unchecked = async (candidate: "confirmed" | "refuted") => {
    const run = await seedRun("org-d", mixed, hoursAgo(1), { status: "succeeded", cost: 0.1 }, [{ kind: "defect", verdict: null }, { kind: "defect", verdict: candidate, filedAs: "friction" }], 0, 0);
    await asSystem(t.db, (tx) => tx.insertInto("jobs").values({ org_id: "org-d", run_id: run.id, kind: "replay", position: 10, finding_key: "ana:f0", status: "failed" }).execute());
    const row = (await withOrg(t.db, "org-d", (tx) => workspaceRuns(tx, "org-d", { projectId: mixed }))).runs.find((r) => r.id === run.id)!;
    const page = runView((await withOrg(t.db, "org-d", (tx) => runSummary(tx, "org-d", run.id)))!);
    return { unchecked: row.unchecked, confirmed: row.confirmed, runPageConfirmed: page.report.confirmed.length };
  };
  expect(await unchecked("confirmed")).toEqual({ unchecked: false, confirmed: 1, runPageConfirmed: 1 });
  expect(await unchecked("refuted")).toEqual({ unchecked: true, confirmed: 0, runPageConfirmed: 0 });
});

test("a run keeps the number of goals it was started with after the plan changes", async () => {
  const changing = await project("org-c", "Changing", "https://changing.test/");
  await seedRun("org-c", changing, hoursAgo(5), { status: "succeeded", cost: 0.2 }, [], 1, 0);
  await withOrg(t.db, "org-c", (tx) => replacePlan(tx, "org-c", changing, { personas: [{ id: "zed", name: "Zed", brief: "b" }], goals: [{ id: "one", instruction: "One thing." }] }));
  const history = await withOrg(t.db, "org-c", (tx) => workspaceRuns(tx, "org-c", { projectId: changing }));
  expect(history.runs[0]).toMatchObject({ goalsReached: 1, goalsTotal: 6 });
});

test("a run counts the same goals as checked as its page: the reached ones and those the product failed", async () => {
  const counted = await project("org-e", "Counted", "https://counted.test/");
  const run = await seedRun("org-e", counted, hoursAgo(1), { status: "succeeded", cost: 0.1 }, [], 2, 3);
  const failedGoals = await withOrg(t.db, "org-e", (tx) => tx.selectFrom("goal_outcomes").select(["persona_key", "goal"]).where("run_id", "=", run.id).where("status", "=", "failed").execute());
  await asSystem(t.db, async (tx) => {
    for (const [i, blockedBy] of (["product", "setup"] as const).entries()) await tx.updateTable("goal_outcomes").set({ blocked_by: blockedBy }).where("run_id", "=", run.id).where("persona_key", "=", failedGoals[i]!.persona_key).where("goal", "=", failedGoals[i]!.goal).execute();
  });
  const row = (await withOrg(t.db, "org-e", (tx) => workspaceRuns(tx, "org-e", { projectId: counted }))).runs[0]!;
  const page = runView((await withOrg(t.db, "org-e", (tx) => runSummary(tx, "org-e", run.id)))!);
  expect(row).toMatchObject({ goalsReached: 2, goalsChecked: 3, goalsTotal: 6 });
  expect({ checked: row.goalsChecked, total: row.goalsTotal }).toEqual({ checked: page.coverage.checked, total: page.coverage.total });
});

test("another organisation's projects and runs never appear", async () => {
  const theirProjects = await withOrg(t.db, "org-b", (tx) => workspaceProjects(tx, "org-b"));
  expect(theirProjects.map((p) => p.id)).toEqual([foreign]);
  expect(theirProjects[0]!.lastRun).toMatchObject({ confirmed: 1, unchecked: false, goalsReached: 6, projectName: "Acme", projectSite: null });
  const ours = await withOrg(t.db, "org-a", (tx) => workspaceProjects(tx, "org-a"));
  expect(ours.map((p) => p.id)).not.toContain(foreign);
  const ourRuns = await withOrg(t.db, "org-a", (tx) => workspaceRuns(tx, "org-a"));
  expect(ourRuns.runs.map((r) => r.id)).not.toContain(theirs.id);
  const theirRuns = await withOrg(t.db, "org-b", (tx) => workspaceRuns(tx, "org-b"));
  expect(theirRuns.runs.map((r) => r.id)).toEqual([theirs.id]);
  expect(await withOrg(t.db, "org-b", (tx) => runCounts(tx, "org-b"))).toEqual({ all: 1, completed: 1, attention: 0 });
  expect(await withOrg(t.db, "org-b", (tx) => workspaceNav(tx, "org-b"))).toEqual({ projects: [{ id: foreign, name: "Acme", address: "app.globex.test" }] });
  expect(await withOrg(t.db, "org-b", (tx) => projectHead(tx, "org-b", acme))).toBeNull();
  expect(await withOrg(t.db, "org-b", (tx) => runHead(tx, "org-b", latest.id))).toBeNull();
  expect(await withOrg(t.db, "org-a", (tx) => runHead(tx, "org-a", latest.id))).toEqual({ number: latest.number, projectName: "Acme" });
  expect(await withOrg(t.db, "org-b", (tx) => runHead(tx, "org-b", theirs.id))).toEqual({ number: theirs.number, projectName: "Acme" });
  expect(await withOrg(t.db, "org-b", (tx) => workspaceRuns(tx, "org-b", { projectId: acme }))).toEqual(nothing);
  expect(await withOrg(t.db, "org-b", (tx) => runCounts(tx, "org-b", acme))).toEqual(noCounts);
  expect(await withOrg(t.db, "org-b", (tx) => projectRunCount(tx, "org-b", acme))).toBe(0);
});

test("row-level security hides the workspace's data even from a query that names it", async () => {
  expect(await withOrg(t.db, "org-b", (tx) => workspaceProjects(tx, "org-a"))).toEqual([]);
  expect(await withOrg(t.db, "org-b", (tx) => workspaceRuns(tx, "org-a"))).toEqual(nothing);
  expect(await withOrg(t.db, "org-b", (tx) => workspaceRuns(tx, "org-a", { projectId: acme }))).toEqual(nothing);
  expect(await withOrg(t.db, "org-b", (tx) => runCounts(tx, "org-a"))).toEqual(noCounts);
  expect(await withOrg(t.db, "org-b", (tx) => workspaceNav(tx, "org-a"))).toEqual({ projects: [] });
  expect(await withOrg(t.db, "org-b", (tx) => projectHead(tx, "org-a", acme))).toBeNull();
  expect(await withOrg(t.db, "org-b", (tx) => projectRunCount(tx, "org-a", acme))).toBe(0);
  expect(await withOrg(t.db, "org-b", (tx) => runHead(tx, "org-a", latest.id))).toBeNull();
});

test("each query keeps to the workspace it names even where row-level security would not stop it", async () => {
  expect(await asSystem(t.db, (tx) => projectHead(tx, "org-b", acme))).toBeNull();
  expect(await asSystem(t.db, (tx) => runHead(tx, "org-b", latest.id))).toBeNull();
  expect((await asSystem(t.db, (tx) => workspaceProjects(tx, "org-b"))).map((p) => p.id)).toEqual([foreign]);
  expect((await asSystem(t.db, (tx) => workspaceRuns(tx, "org-b"))).runs.map((r) => r.id)).toEqual([theirs.id]);
  expect(await asSystem(t.db, (tx) => runCounts(tx, "org-b"))).toEqual({ all: 1, completed: 1, attention: 0 });
  expect(await asSystem(t.db, (tx) => workspaceNav(tx, "org-b"))).toEqual({ projects: [{ id: foreign, name: "Acme", address: "app.globex.test" }] });
  const acmeRuns = (await asSystem(t.db, (tx) => workspaceRuns(tx, "org-a", { projectId: acme }))).runs;
  expect(acmeRuns.map((r) => r.projectSite)).toEqual([null, null, null, null]);
});

test("the plan page counts the project's runs", async () => {
  expect(await withOrg(t.db, "org-a", (tx) => projectRunCount(tx, "org-a", acme))).toBe(4);
  expect(await withOrg(t.db, "org-a", (tx) => projectRunCount(tx, "org-a", empty))).toBe(0);
});

test("a run whose every defect's replay failed before any judge reads as not checked, in the history and as a project's last run, as on the run page", async () => {
  const org = "org-d";
  const unchecked = await project(org, "Unchecked", "https://unchecked.test/");
  const run = await seedRun(org, unchecked, hoursAgo(1), { status: "succeeded", cost: 0.1 }, [{ kind: "defect", verdict: null }, { kind: "defect", verdict: null }, { kind: "friction", verdict: null }], 0, 0);
  const replay = (key: string, status: string, position: number) => ({ org_id: org, run_id: run.id, kind: "replay", position, finding_key: key, status, error: "the provider refused the key" });
  await asSystem(t.db, (tx) => tx.insertInto("jobs").values([replay("ana:f0", "failed", 100), replay("ana:f1", "failed", 101)]).execute());
  const lineOf = async () => (await withOrg(t.db, org, (tx) => workspaceRuns(tx, org, { projectId: unchecked }))).runs[0]!;
  expect(await lineOf()).toMatchObject({ id: run.id, confirmed: 0, unchecked: true });
  expect((await withOrg(t.db, org, (tx) => workspaceProjects(tx, org))).find((p) => p.id === unchecked)!.lastRun).toMatchObject({ id: run.id, unchecked: true });
  expect(runView((await withOrg(t.db, org, (tx) => runSummary(tx, org, run.id)))!).headline).toBe("None of the reported defects could be checked: every replay failed.");
  await asSystem(t.db, (tx) => tx.insertInto("jobs").values({ org_id: org, run_id: run.id, kind: "judge", position: 102, finding_key: "ana:f1", status: "failed" }).execute());
  expect(await lineOf()).toMatchObject({ unchecked: false });
  expect(runView((await withOrg(t.db, org, (tx) => runSummary(tx, org, run.id)))!).headline).toBe("None of the reported defects was confirmed.");
});

test("a defect grouped under another is never replayed, and does not stop a run whose replays all failed from reading as not checked", async () => {
  const org = "org-d";
  const grouped = await project(org, "Grouped", "https://grouped.test/");
  const run = await seedRun(org, grouped, hoursAgo(2), { status: "succeeded", cost: 0.1 }, [{ kind: "defect", verdict: null }, { kind: "defect", verdict: null }], 0, 0);
  await asSystem(t.db, async (tx) => {
    await tx.updateTable("findings").set({ same_as: "ana:f0" }).where("run_id", "=", run.id).where("key", "=", "ana:f1").execute();
    await tx.insertInto("jobs").values({ org_id: org, run_id: run.id, kind: "replay", position: 100, finding_key: "ana:f0", status: "failed", error: "the provider refused the key" }).execute();
  });
  expect((await withOrg(t.db, org, (tx) => workspaceRuns(tx, org, { projectId: grouped }))).runs[0]).toMatchObject({ id: run.id, unchecked: true });
  expect(runView((await withOrg(t.db, org, (tx) => runSummary(tx, org, run.id)))!).headline).toBe("None of the reported defects could be checked: every replay failed.");
});

test("a run with no defects, or a defect whose replay has not failed, is not marked unchecked", async () => {
  const org = "org-d";
  const plain = await project(org, "Plain", "https://plain.test/");
  const none = await seedRun(org, plain, hoursAgo(3), { status: "succeeded", cost: 0.1 }, [], 0, 0);
  const pending = await seedRun(org, plain, hoursAgo(2), { status: "succeeded", cost: 0.1 }, [{ kind: "defect", verdict: null }], 0, 0);
  await asSystem(t.db, (tx) => tx.insertInto("jobs").values({ org_id: org, run_id: pending.id, kind: "replay", position: 100, finding_key: "ana:f0", status: "succeeded" }).execute());
  const runs = (await withOrg(t.db, org, (tx) => workspaceRuns(tx, org, { projectId: plain }))).runs;
  expect(runs.map((r) => [r.id, r.unchecked])).toEqual([[pending.id, false], [none.id, false]]);
});

test("a run number reaches only the workspace's own run with that number, never another workspace's", async () => {
  expect(await withOrg(t.db, "org-b", (tx) => runIdByNumber(tx, "org-b", theirs.number))).toBe(theirs.id);
  expect(await withOrg(t.db, "org-a", (tx) => runIdByNumber(tx, "org-a", latest.number))).toBe(latest.id);
  const ownRun = async (orgId: string, number: number) => (await asSystem(t.db, (tx) => tx.selectFrom("runs").select("id").where("org_id", "=", orgId).where("number", "=", number).executeTakeFirst()))?.id ?? null;
  expect(await withOrg(t.db, "org-a", (tx) => runIdByNumber(tx, "org-a", theirs.number))).toBe(await ownRun("org-a", theirs.number));
  expect(await withOrg(t.db, "org-b", (tx) => runIdByNumber(tx, "org-a", latest.number))).toBeNull();
  expect(await asSystem(t.db, (tx) => runIdByNumber(tx, "org-b", latest.number))).toBe(await ownRun("org-b", latest.number));
  expect(await withOrg(t.db, "org-a", (tx) => runIdByNumber(tx, "org-a", 9999))).toBeNull();
});

test("a run line names its plan only when the project has several, or when the plan was removed, and a project's runs can be narrowed to one plan", async () => {
  const org = "org-a";
  const solo = await withOrg(t.db, org, (tx) => createProject(tx, org, ConfigNamed("Solo"), keys));
  const soloRun = await seedRun(org, solo, hoursAgo(1), { status: "succeeded", cost: 0.2 }, [], 1, 0);
  const lines = async (projectId: string, planId?: string) => (await withOrg(t.db, org, (tx) => workspaceRuns(tx, org, { projectId, ...(planId ? { planId } : {}) }))).runs;
  expect((await lines(solo)).map((r) => r.planName)).toEqual([null]);

  const two = await withOrg(t.db, org, (tx) => createProject(tx, org, ConfigNamed("Duo"), keys));
  const second = await withOrg(t.db, org, (tx) => createPlan(tx, org, two, { name: "Invitations", personas: [{ id: "kofi", name: "Kofi", brief: "b" }], goals: [{ id: "g", instruction: "Invite.", personaId: "kofi" }] }));
  const first = (await withOrg(t.db, org, (tx) => listPlans(tx, org, two)))[0]!;
  const a = await seedRun(org, two, hoursAgo(3), { status: "succeeded", cost: 0.2 }, [], 1, 0);
  await asSystem(t.db, (tx) => tx.updateTable("runs").set({ plan_id: second.id, plan_name: "Invitations" }).where("id", "=", a.id).execute());
  const b = await seedRun(org, two, hoursAgo(2), { status: "succeeded", cost: 0.2 }, [], 1, 0);
  expect((await lines(two)).map((r) => [r.id, r.planName])).toEqual([[b.id, first.name], [a.id, "Invitations"]]);
  expect((await lines(two, second.id)).map((r) => r.id)).toEqual([a.id]);
  expect((await lines(two, first.id)).map((r) => r.id)).toEqual([b.id]);
  expect(await withOrg(t.db, org, (tx) => runCounts(tx, org, two, second.id))).toEqual({ all: 1, completed: 1, attention: 0 });
  expect(await withOrg(t.db, org, (tx) => runCounts(tx, org, two))).toEqual({ all: 2, completed: 2, attention: 0 });
  const summary = await withOrg(t.db, org, (tx) => runSummary(tx, org, a.id));
  expect(summary!.planName).toBe("Invitations");
  expect((await withOrg(t.db, org, (tx) => runSummary(tx, org, soloRun.id)))!.planName).toBeNull();

  await withOrg(t.db, org, (tx) => renamePlan(tx, org, two, second.id, "Team invites"));
  expect((await lines(two)).map((r) => [r.id, r.planName])).toEqual([[b.id, first.name], [a.id, "Team invites"]]);
  expect((await withOrg(t.db, org, (tx) => runSummary(tx, org, a.id)))!.planName).toBe("Team invites");

  await withOrg(t.db, org, (tx) => removePlan(tx, org, two, second.id));
  expect((await lines(two)).map((r) => [r.id, r.planName])).toEqual([[b.id, null], [a.id, "Team invites"]]);
  expect((await withOrg(t.db, org, (tx) => runSummary(tx, org, a.id)))!.planName).toBe("Team invites");
});
