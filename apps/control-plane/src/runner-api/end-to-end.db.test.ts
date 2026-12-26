import { randomBytes } from "node:crypto";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createServer, type Server } from "node:http";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ProjectConfigSchema } from "@usetrawler/protocol";
import { createModel } from "@usetrawler/core";
import { tool } from "ai";
import { z } from "zod";
import { workOnce } from "../../../runner/src/worker.ts";
import { s3Store } from "../artifacts/store.ts";
import { testStorage } from "../artifacts/test-storage.ts";
import { withOrg } from "../db/tenancy.ts";
import { testDb } from "../db/test-db.ts";
import { Keyring } from "../lib/secrets.ts";
import { setModelKey } from "../credentials/credentials.ts";
import { resetPriceCache } from "../llm/prices.ts";
import { handleChatCompletions } from "../llm-proxy/proxy.ts";
import { createProject } from "../projects/projects.ts";
import { runView } from "../runs/report.ts";
import { cancelRun, runSummary, startRun } from "../runs/runs.ts";
import { logError, scrubberWith } from "../server/log.ts";
import { FetchRefused } from "../setup/safe-fetch.ts";
import { handleArtifactUpload, handleClaim, handleComplete, handleEvents, handleRelease, type RunnerApiDeps } from "./handlers.ts";

vi.mock("../server/log.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../server/log.ts")>();
  return { ...real, scrubberWith: vi.fn(real.scrubberWith), logError: vi.fn(real.logError) };
});

const t = await testDb();
const bucket = await testStorage();
afterAll(async () => {
  await bucket.drop();
  await t.drop();
});
const keys = new Keyring(randomBytes(32));
const runnerToken = "runner-" + "r".repeat(40);
const deps: RunnerApiDeps = { db: t.db, keys, runnerToken, claimWaitMs: 50, pollMs: 10, artifacts: s3Store(bucket.storage) };
const PAGE_URL = "https://app.acme.test/invoices/new?step=2&token=secret-reset-token#section";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(64)]);
const ORG_KEY = "sk-or-v1-" + "k".repeat(64);
let server: Server;
let openRouter: Server;
let base = "";
let openRouterBase = "";
const seen: Array<{ url?: string; auth: string | undefined; key?: unknown; body: Record<string, unknown> }> = [];
let replies: unknown[] = [];

const usage = { prompt_tokens: 1200, completion_tokens: 30, total_tokens: 1230, cost: 0.001 };
const toolReply = (name: string, args: unknown) => ({
  id: "gen", object: "chat.completion", created: 1, model: "m/agent",
  choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: `call-${name}-${seen.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
  usage,
});
const textReply = (content: string) => ({ id: "gen", object: "chat.completion", created: 1, model: "m/judge", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage });
const upstreamError = (status: number, message: string) => ({ status, body: { error: { code: status, message } } });
const viaFakeUpstream: typeof fetch = (url, init) => fetch(String(url).replace(/^https:\/\/api\.(openai|anthropic)\.com\/v1/, openRouterBase), init);

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(`http://cp.test${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const match = /^\/api\/jobs\/([^/]+)\/(events|complete|release)$/.exec(req.url ?? "");
    const upload = /^\/api\/jobs\/([^/]+)\/artifacts\?/.exec(req.url ?? "");
    const response = req.url === "/api/llm/v1/chat/completions" ? await handleChatCompletions(request, { db: t.db, keys, openRouterUrl: openRouterBase, fetch: viaFakeUpstream, retryBaseMs: 1 }) : req.url === "/api/runner/claim" ? await handleClaim(request, deps) : upload ? await handleArtifactUpload(request, upload[1]!, deps) : match ? await (match[2] === "events" ? handleEvents : match[2] === "release" ? handleRelease : handleComplete)(request, match[1]!, deps) : new Response(null, { status: 404 });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  openRouter = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.url === "/api/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "deepseek/deepseek-v4.1-flash", pricing: { prompt: "0.0000003", completion: "0.0000012" } }] }));
    }
    seen.push({ url: req.url, auth: req.headers.authorization, key: req.headers["x-api-key"], body: JSON.parse(Buffer.concat(chunks).toString()) });
    const reply = replies.shift();
    if (reply && typeof reply === "object" && "delayMs" in reply) await new Promise((r) => setTimeout(r, (reply as { delayMs: number }).delayMs));
    if (reply && typeof reply === "object" && "status" in reply) {
      const { status, body, raw } = reply as { status: number; body?: unknown; raw?: string };
      res.writeHead(status, { "content-type": "application/json" });
      return res.end(raw ?? JSON.stringify(body));
    }
    res.writeHead(reply ? 200 : 500, { "content-type": "application/json" });
    res.end(JSON.stringify(reply ?? { error: { message: "no scripted reply" } }));
  });
  await new Promise<void>((r) => openRouter.listen(0, "127.0.0.1", r));
  openRouterBase = `http://127.0.0.1:${(openRouter.address() as { port: number }).port}/api/v1`;
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-a', 'A', 'a', now())`.execute(t.db);
  await withOrg(t.db, "org-a", (tx) => setModelKey(tx, "org-a", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  resetPriceCache();
});
afterAll(() => new Promise<void>((r) => server.close(() => openRouter.close(() => r()))));

const worker = () => ({
  controlPlane: base, runnerToken, log: () => {}, flushMs: 5, retryBaseMs: 5,
  model: (modelId: string, jobToken: string) => createModel({ modelId, apiKey: jobToken, baseURL: `${base}/api/llm/v1` }),
  openBrowser: async () => ({ tools: { browser_snapshot: tool({ inputSchema: z.object({}), execute: async () => "the invoice form" }) }, fillField: async () => "typed", screenshot: async () => ({ bytes: PNG, contentType: "image/png" as const }), pageUrl: () => PAGE_URL, close: async () => {} }),
});

test("a run goes from start to a confirmed defect, with the screenshots of its report and its replay, through the real runner API and worker", async () => {
  const config = ProjectConfigSchema.parse({
    name: "Acme", targetUrl: "https://app.acme.test/",
    personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "Save an invoice." }],
  });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  const run = await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  replies = [
    toolReply("browser_snapshot", {}),
    toolReply("submit_finding", { kind: "defect", goal: "g", title: "Saving fails", observed: "Save returned an error page", reproduction: ["Open https://app.acme.test/invoices/new", "Click Save"], severity: "high" }),
    toolReply("goal_status", { goal: "g", status: "failed", blockedBy: "product", note: "error page" }),
    toolReply("finish", { summary: "done" }),
    toolReply("report_replay", { completed: true, observed: "An Internal Server Error page appeared", blockedAt: null }),
    toolReply("report_verdict", { verdict: "confirmed" }),
  ];
  seen.length = 0;
  for (let i = 0; i < 3; i++) expect(await workOnce(worker())).toBe("done");
  expect(await workOnce(worker())).toBe("idle");
  const summary = await withOrg(t.db, "org-a", (tx) => runSummary(tx, "org-a", run.id));
  expect(summary).toMatchObject({ status: "succeeded" });
  expect(summary!.findings).toEqual([expect.objectContaining({ key: "ana:f1", title: "Saving fails", verdict: "confirmed", replay: expect.objectContaining({ completed: true }), url: "https://app.acme.test/invoices/new?step=2&token=%E2%80%A2%E2%80%A2%E2%80%A2" })]);
  const replayCalls = seen.map((c) => JSON.stringify(c.body)).filter((b) => b.includes("report_replay"));
  expect(replayCalls.length).toBeGreaterThan(0);
  expect(replayCalls.join("")).not.toContain("step=2");
  const { reported, replayed } = summary!.findings[0]!.screenshots;
  const listed = await bucket.client.send(new ListObjectsV2Command({ Bucket: bucket.storage.bucket, Prefix: `orgs/org-a/runs/${run.id}/` }));
  expect((listed.Contents ?? []).map((o) => o.Key).sort()).toEqual([reported, replayed].map((id) => `orgs/org-a/runs/${run.id}/${id}.png`).sort());
  expect(summary!.goals).toEqual([{ personaKey: "ana", goal: "g", status: "failed", note: "error page", blockedBy: "product" }]);
  expect(summary!.costUsd).toBeCloseTo(0.006, 6);
  expect(seen).toHaveLength(6);
  for (const call of seen) {
    expect(call.auth).toBe(`Bearer ${ORG_KEY}`);
    expect(call.body).toMatchObject({ usage: { include: true }, provider: { data_collection: "deny" } });
  }
  expect(seen.map((c) => c.body.model)).toEqual(["m/agent", "m/agent", "m/agent", "m/agent", "m/agent", "m/judge"]);
  expect(seen.at(-1)!.body).toMatchObject({ max_tokens: 8000, tools: [expect.objectContaining({ function: expect.objectContaining({ name: "report_verdict" }) })] });
  const { rows } = await sql<{ n: number; cost: string }>`select count(*)::int as n, sum(cost_usd) as cost from llm_usage where run_id = ${run.id}`.execute(t.db);
  expect(rows[0]).toEqual({ n: 6, cost: "0.006000" });
});

test("a run that spends its cap mid-session is stopped by the proxy, and the job ends as budget", async () => {
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "lee", name: "Lee", brief: "b" }], goals: [{ id: "g", instruction: "Look around." }] });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  const run = await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 0.0015, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  replies = Array.from({ length: 5 }, () => toolReply("note", { text: "looking" }));
  seen.length = 0;
  expect(await workOnce(worker())).toBe("done");
  expect(seen).toHaveLength(2);
  const summary = await withOrg(t.db, "org-a", (tx) => runSummary(tx, "org-a", run.id));
  expect(summary).toMatchObject({ status: "stopped_budget" });
  expect(summary!.costUsd).toBeCloseTo(0.002, 6);
  expect(summary!.jobs[0]).toMatchObject({ status: "succeeded", stopped_by: "budget" });
});

test("a key the provider starts refusing mid-run fails each session with the proxy's reason, and the run ends Failed", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-k', 'K', 'k', now())`.execute(t.db);
  await withOrg(t.db, "org-k", (tx) => setModelKey(tx, "org-k", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "noor", name: "Noor", brief: "b" }, { id: "tao", name: "Tao", brief: "b" }], goals: [{ id: "g", instruction: "Look around." }] });
  const project = await withOrg(t.db, "org-k", (tx) => createProject(tx, "org-k", config, keys));
  const run = await withOrg(t.db, "org-k", (tx) => startRun(tx, "org-k", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  replies = [toolReply("note", { text: "looking" }), upstreamError(401, "User not found."), upstreamError(402, "Insufficient credits.")];
  seen.length = 0;
  expect(await workOnce(worker())).toBe("done");
  expect(await workOnce(worker())).toBe("done");
  expect(await workOnce(worker())).toBe("idle");
  expect(seen).toHaveLength(3);
  const summary = (await withOrg(t.db, "org-k", (tx) => runSummary(tx, "org-k", run.id)))!;
  expect(summary.status).toBe("failed");
  expect(summary.jobs.map((j) => ({ status: j.status, stopped_by: j.stopped_by, error: j.error }))).toEqual([
    { status: "failed", stopped_by: "error", error: "the provider refused the workspace key; an owner or admin can replace it in Settings" },
    { status: "failed", stopped_by: "error", error: "the provider account behind the workspace key is out of credits" },
  ]);
  const view = runView(summary);
  expect(view.headline).toBe("This run could not finish.");
  expect(view.personas.map((p) => ({ name: p.name, state: p.state, error: p.error }))).toEqual([
    { name: "Noor", state: "failed", error: "the provider refused the workspace key; an owner or admin can replace it in Settings" },
    { name: "Tao", state: "failed", error: "the provider account behind the workspace key is out of credits" },
  ]);
});

test("a run left with less than one output token of its cap is stopped at the cap when a runner asks for its next job, not refused call by call until it reads Complete", async () => {
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "mia", name: "Mia", brief: "b" }, { id: "raj", name: "Raj", brief: "b" }], goals: [{ id: "g", instruction: "Look around." }] });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  const run = await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 0.01, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  await sql`update runs set cost_usd = budget_usd - 0.000001 where id = ${run.id}`.execute(t.db);
  seen.length = 0;
  expect(await workOnce(worker())).toBe("idle");
  expect(seen).toHaveLength(0);
  const summary = await withOrg(t.db, "org-a", (tx) => runSummary(tx, "org-a", run.id));
  expect(summary).toMatchObject({ status: "stopped_budget" });
  expect(summary!.jobs.map((j) => [j.persona_key, j.status])).toEqual([["mia", "cancelled"], ["raj", "cancelled"]]);
});

test("a run whose cost only the proxy can see is stopped at the cap by the proxy, and the session ends as stopped by the budget", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-c', 'C', 'c', now())`.execute(t.db);
  await withOrg(t.db, "org-c", (tx) => setModelKey(tx, "org-c", { provider: "openai", key: "sk-proj-" + "c".repeat(40) }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "cy", name: "Cy", brief: "b" }], goals: [{ id: "g", instruction: "Look around." }] });
  const project = await withOrg(t.db, "org-c", (tx) => createProject(tx, "org-c", config, keys));
  const run = await withOrg(t.db, "org-c", (tx) => startRun(tx, "org-c", project, keys, { budgetUsd: 0.002, agentModel: "gpt-5-mini", judgeModel: "gpt-5-mini", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "openai", price: { promptUsdPerMtok: 1, completionUsdPerMtok: 1 } }));
  replies = Array.from({ length: 5 }, () => ({ ...toolReply("note", { text: "looking" }), usage: { prompt_tokens: 1200, completion_tokens: 30, total_tokens: 1230 } }));
  seen.length = 0;
  expect(await workOnce({ ...worker(), flushMs: 60_000 })).toBe("done");
  expect(seen).toHaveLength(2);
  const summary = (await withOrg(t.db, "org-c", (tx) => runSummary(tx, "org-c", run.id)))!;
  expect(summary.status).toBe("stopped_budget");
  expect(summary.costUsd).toBeCloseTo(0.00246, 6);
  expect(summary.jobs[0]).toMatchObject({ status: "succeeded", stopped_by: "budget", error: null, usage: expect.objectContaining({ steps: 2, costUsd: 0 }) });
  expect(runView(summary).headline).toMatch(/^Stopped at the spending limit\. No defects /);
});

test("the proxy marks the 402s that mean the run stopped the job, and only those", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-m', 'M', 'm', now())`.execute(t.db);
  await withOrg(t.db, "org-m", (tx) => setModelKey(tx, "org-m", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "mo", name: "Mo", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-m", (tx) => createProject(tx, "org-m", config, keys));
  const run = await withOrg(t.db, "org-m", (tx) => startRun(tx, "org-m", project, keys, { budgetUsd: 0.01, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const refusal = async () => {
    const res = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, retryBaseMs: 1 });
    expect(res.status).toBe(402);
    return ((await res.json()) as { error: unknown }).error;
  };

  replies = [upstreamError(401, "User not found.")];
  expect(await refusal()).toEqual({ code: 402, message: "the provider refused the workspace key; an owner or admin can replace it in Settings" });
  replies = [upstreamError(402, "Insufficient credits.")];
  expect(await refusal()).toEqual({ code: 402, message: "the provider account behind the workspace key is out of credits" });
  await withOrg(t.db, "org-m", (tx) => setModelKey(tx, "org-m", { provider: "openai", key: "sk-proj-" + "m".repeat(40) }, "u", keys));
  expect(await refusal()).toEqual({ code: 402, message: "the workspace key changed to another provider or endpoint; start a new run" });
  await sql`delete from credentials where org_id = 'org-m'`.execute(t.db);
  expect(await refusal()).toEqual({ code: 402, message: "the workspace has no model key" });
  await withOrg(t.db, "org-m", (tx) => setModelKey(tx, "org-m", { provider: "openrouter", key: ORG_KEY }, "u", keys));

  await sql`update runs set cost_usd = budget_usd - 0.000001 where id = ${run.id}`.execute(t.db);
  expect(await refusal()).toEqual({ code: 402, message: "the run has spent its budget", type: "job_stopped" });
  await sql`update runs set status = 'cancelled' where id = ${run.id}`.execute(t.db);
  expect(await refusal()).toEqual({ code: 402, message: "the run is no longer active", type: "job_stopped" });
  await sql`update jobs set status = 'succeeded' where id = ${job.jobId}`.execute(t.db);
  expect(await refusal()).toEqual({ code: 402, message: "the job is over", type: "job_stopped" });
});

test("the proxy refuses a stranger, a model the run did not choose, and streaming", async () => {
  const call = (token: string, body: unknown) => handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), { db: t.db, keys, openRouterUrl: openRouterBase });
  expect((await call("x".repeat(43), { model: "m/agent", messages: [] })).status).toBe(401);
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "kim", name: "Kim", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  seen.length = 0;
  expect((await call(job.token, { model: "openai/gpt-5-pro", messages: [] })).status).toBe(400);
  expect((await call(job.token, { model: "m/agent", stream: true, messages: [] })).status).toBe(400);
  expect(seen).toHaveLength(0);
  replies = [textReply("ok")];
  const smuggled = await call(job.token, { model: "m/agent", messages: [{ role: "user", content: "hi" }], models: ["openai/gpt-5-pro"], route: "fallback", plugins: [{ id: "web" }], provider: { data_collection: "allow", order: ["x"] }, n: 5, usage: { include: false } });
  expect(smuggled.status).toBe(200);
  expect(seen[0]!.body).toEqual({ model: "m/agent", messages: [{ role: "user", content: "hi" }], max_tokens: 16_000, usage: { include: true }, provider: { data_collection: "deny", allow_fallbacks: true } });
  await handleComplete(new Request(`${base}/api/jobs/${job.jobId}/complete`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "x-trawler-protocol": "8", "content-type": "application/json" }, body: JSON.stringify({ usage: { model: "m/agent", inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0 }, stoppedBy: "finish" }) }), job.jobId, deps);
  expect((await call(job.token, { model: "m/agent", messages: [] })).status).toBe(402);
});

test("the proxy bounds a call by what is left of the cap, prices calls OpenRouter reports as free, lets one call run at a time, and never passes a 200 error on", async () => {
  const model = "deepseek/deepseek-v4.1-flash";
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "bo", name: "Bo", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  const run = await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 0.01, agentModel: model, judgeModel: model, maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const call = (body: Record<string, unknown> = {}) => handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], ...body }) }), { db: t.db, keys, openRouterUrl: openRouterBase, retryBaseMs: 1 });

  seen.length = 0;
  replies = [{ ...textReply("ok"), usage: { prompt_tokens: 10_000, completion_tokens: 100 } }];
  expect((await call({ max_tokens: 100_000 })).status).toBe(200);
  expect(seen[0]!.body.max_tokens).toBe(Math.min(16_000, Math.floor((0.01 * 1e6) / 1.2)));
  const cost = async () => Number((await sql<{ cost_usd: string }>`select cost_usd from runs where id = ${run.id}`.execute(t.db)).rows[0]!.cost_usd);
  expect(await cost()).toBeCloseTo((10_000 * 0.3 + 100 * 1.2) / 1e6, 9);

  const before = await cost();
  replies = [{ ...textReply("ok"), usage: { prompt_tokens: 10_000, completion_tokens: 100, cost: 0.0004 } }];
  expect((await call()).status).toBe(200);
  expect(await cost()).toBeCloseTo(before + 0.0004, 9);

  replies = [{ error: { message: "provider exploded", code: 500 } }];
  const failed = await call();
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({ error: { code: 502, message: "provider exploded" } });

  replies = [{ error: { message: `${"x".repeat(280)} rejected ${ORG_KEY}`, code: 400 } }];
  expect(await (await call()).json()).toEqual({ error: { code: 502, message: `${"x".repeat(280)} rejected •••` } });

  const longest = `${ORG_KEY} ${"x".repeat(4_000 - ORG_KEY.length - 1)}`;
  replies = [upstreamError(400, longest)];
  vi.mocked(scrubberWith).mockClear();
  expect(await (await call()).json()).toEqual({ error: { code: 400, message: `••• ${"x".repeat(296)}` } });
  expect(scrubberWith).toHaveBeenCalledTimes(1);
  replies = [upstreamError(400, `${longest}x`)];
  vi.mocked(scrubberWith).mockClear();
  expect(await (await call()).json()).toEqual({ error: { code: 400, message: "the provider answered 400; its explanation was too long to show" } });
  expect(scrubberWith).not.toHaveBeenCalled();

  const unreadable: Array<[number, { body?: unknown; raw?: string }, number]> = [[200, { body: null }, 422], [400, { body: null }, 400], [404, { body: 123 }, 404], [200, { raw: "not json" }, 422], [400, { raw: "not json" }, 400]];
  for (const [status, reply, code] of unreadable) {
    replies = [{ status, ...reply }];
    expect(await (await call()).json()).toEqual({ error: { code, message: "the provider sent an unreadable answer", ...(code === 422 ? { type: "answer_unusable" } : {}) } });
    await sql`update runs set cost_usd = 0, status = 'running', finished_at = null where id = ${run.id}`.execute(t.db);
  }
  replies = [{ status: 404, body: { error: { message: ["x"] } } }];
  vi.mocked(scrubberWith).mockClear();
  expect(await (await call()).json()).toEqual({ error: { code: 404, message: "the provider answered 404" } });
  expect(scrubberWith).not.toHaveBeenCalled();

  replies = [{ ...textReply("slow"), delayMs: 300 }];
  const first = call();
  await new Promise((r) => setTimeout(r, 50));
  expect((await call()).status).toBe(429);
  expect((await first).status).toBe(200);
});

test("a run on a direct provider goes to that provider without OpenRouter extras, and an unpriced model stops at its token cap", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-o', 'O', 'o', now())`.execute(t.db);
  await withOrg(t.db, "org-o", (tx) => setModelKey(tx, "org-o", { provider: "openai", key: "sk-proj-" + "p".repeat(40) }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "oz", name: "Oz", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-o", (tx) => createProject(tx, "org-o", config, keys));
  const run = await withOrg(t.db, "org-o", (tx) => startRun(tx, "org-o", project, keys, { budgetUsd: 5, agentModel: "gpt-5-mini", judgeModel: "gpt-5-mini", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "openai", tokenCap: 2000 }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const toOpenAi: string[] = [];
  const routed: typeof fetch = (url, init) => {
    const target = String(url);
    if (target.startsWith("https://api.openai.com/v1")) toOpenAi.push(target);
    return fetch(target.replace("https://api.openai.com/v1", openRouterBase), init);
  };
  const call = () => handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "gpt-5-mini", messages: [{ role: "user", content: "hi" }], reasoning: { effort: "high" } }) }), { db: t.db, keys, openRouterUrl: openRouterBase, fetch: routed, retryBaseMs: 1 });
  seen.length = 0;
  replies = [{ ...textReply("ok"), usage: { prompt_tokens: 1500, completion_tokens: 600 } }];
  expect((await call()).status).toBe(200);
  expect(toOpenAi).toEqual(["https://api.openai.com/v1/chat/completions"]);
  expect(seen[0]!.auth).toBe("Bearer sk-proj-" + "p".repeat(40));
  expect(seen[0]!.body).toEqual({ model: "gpt-5-mini", messages: [{ role: "user", content: "hi" }], max_tokens: 2000 });
  const summary = await withOrg(t.db, "org-o", (tx) => runSummary(tx, "org-o", run.id));
  expect(summary).toMatchObject({ status: "stopped_budget", costUsd: 0, tokensUsed: 2100, tokenCap: 2000, provider: "openai" });
  expect((await call()).status).toBe(402);
});

test("a timed-out call is answered 504 after one attempt whichever fetch timed out, even while its answer is read, a refused address is not tried again, and a dropped connection still is", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-t', 'T', 't', now())`.execute(t.db);
  await withOrg(t.db, "org-t", (tx) => setModelKey(tx, "org-t", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ti", name: "Ti", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-t", (tx) => createProject(tx, "org-t", config, keys));
  const run = await withOrg(t.db, "org-t", (tx) => startRun(tx, "org-t", project, keys, { budgetUsd: 5, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const attempts = async (rejection: () => unknown) => {
    let tried = 0;
    const failing: typeof fetch = async () => {
      tried++;
      throw rejection();
    };
    const res = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, fetch: failing, retryBaseMs: 1 });
    return { status: res.status, message: ((await res.json()) as { error: { message: string } }).error.message, tried };
  };
  const guardedTimeout = () => Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR", cause: new DOMException("The operation was aborted due to timeout", "TimeoutError") });

  expect(await attempts(guardedTimeout)).toEqual({ status: 504, message: "the provider did not answer in time", tried: 1 });
  expect(await attempts(() => new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toEqual({ status: 504, message: "the provider did not answer in time", tried: 1 });
  expect(await attempts(() => new FetchRefused("private", "the address is not allowed"))).toEqual({ status: 502, message: "the provider could not be reached", tried: 1 });
  expect(await attempts(() => new FetchRefused("status", "HTTP 700"))).toEqual({ status: 502, message: "the provider could not be reached", tried: 1 });
  expect(await attempts(() => new FetchRefused("too_long", "the answer is too large", 500))).toEqual({ status: 502, message: "the provider's answer was too large", tried: 1 });
  expect(await attempts(() => Object.assign(new Error("The operation was aborted"), { name: "AbortError" }))).toEqual({ status: 502, message: "the provider could not be reached", tried: 3 });
  expect(await attempts(() => new TypeError("fetch failed"))).toEqual({ status: 502, message: "the provider could not be reached", tried: 3 });

  const cutOff = async (reason: unknown) => {
    const body = new ReadableStream({ start: (controller) => controller.error(reason) });
    const res = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, fetch: async () => new Response(body, { status: 200 }), retryBaseMs: 1 });
    return { status: res.status, message: ((await res.json()) as { error: { message: string } }).error.message };
  };
  expect(await cutOff(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toEqual({ status: 504, message: "the provider did not answer in time" });
  expect(await cutOff(new TypeError("terminated"))).toEqual({ status: 502, message: "the provider could not be reached" });
});

test("a 403 for flagged or blocked input passes the provider's reason on, while a 403 about permissions, an unreadable one and any 401 still mean a refused key", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-q', 'Q', 'q', now())`.execute(t.db);
  await withOrg(t.db, "org-q", (tx) => setModelKey(tx, "org-q", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "qi", name: "Qi", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-q", (tx) => createProject(tx, "org-q", config, keys));
  const run = await withOrg(t.db, "org-q", (tx) => startRun(tx, "org-q", project, keys, { budgetUsd: 5, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const answer = async (status: number, body: unknown, model = "m/agent") => {
    const upstream: typeof fetch = async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    const res = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, fetch: upstream, retryBaseMs: 1 });
    return { status: res.status, error: ((await res.json()) as { error: unknown }).error };
  };
  const moderated = { error: { code: 403, message: "openai/gpt-5 requires moderation on OpenRouter. Your input was flagged for \"violence\".", metadata: { reasons: ["violence"], flagged_input: "Delete the whole account and...", provider_name: "OpenAI", model_slug: "openai/gpt-5" } } };
  expect(await answer(403, moderated)).toEqual({ status: 403, error: { code: 403, message: "openai/gpt-5 requires moderation on OpenRouter. Your input was flagged for \"violence\"." } });
  expect(await answer(403, { error: { code: 403, message: "Request blocked by your organization's guardrail." } })).toEqual({ status: 403, error: { code: 403, message: "Request blocked by your organization's guardrail." } });
  expect(await answer(403, { error: { code: 403, message: "Request rejected.", metadata: { reasons: ["self-harm"], flagged_input: "..." } } })).toEqual({ status: 403, error: { code: 403, message: "Request rejected." } });
  expect(await answer(403, { error: { code: 403, message: "Request rejected.", metadata: { flagged_input: "..." } } })).toEqual({ status: 403, error: { code: 403, message: "Request rejected." } });
  expect(await answer(403, { error: { code: 403, message: `Input flagged; key ${ORG_KEY} was used.`, metadata: { reasons: ["hate"] } } })).toEqual({ status: 403, error: { code: 403, message: "Input flagged; key ••• was used." } });

  const keyRefused = { status: 402, error: { code: 402, message: "the provider refused the workspace key; an owner or admin can replace it in Settings" } };
  expect(await answer(403, { type: "error", error: { type: "permission_error", message: "Your API key does not have permission to use the specified resource." } })).toEqual(keyRefused);
  expect(await answer(403, "<html>Forbidden</html>")).toEqual(keyRefused);
  expect(await answer(403, [{ error: { code: 403, message: "Permission denied: Consumer has been suspended.", status: "PERMISSION_DENIED" } }])).toEqual(keyRefused);
  expect(await answer(400, [{ error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" } }])).toEqual(keyRefused);
  expect(await answer(400, [{ error: { code: 400, message: "Invalid value at 'max_tokens'", status: "INVALID_ARGUMENT" } }])).toEqual({ status: 400, error: { code: 400, message: "Invalid value at 'max_tokens'" } });
  expect(await answer(200, { error: "model overloaded" })).toEqual({ status: 502, error: { code: 502, message: "model overloaded" } });
  expect(await answer(401, { error: { code: 401, message: "Input flagged by moderation." } })).toEqual(keyRefused);
  expect(await answer(401, "")).toEqual(keyRefused);

  await sql`update runs set agent_model = 'anthropic/claude-sonnet-5.6' where id = ${run.id}`.execute(t.db);
  const notThisModel = { type: "error", error: { type: "permission_error", message: "Your API key cannot use this model." } };
  expect(await answer(403, notThisModel, "anthropic/claude-sonnet-5")).toEqual({ status: 403, error: { code: 403, message: "Your API key cannot use this model." } });
  expect(await answer(401, "", "anthropic/claude-sonnet-5")).toEqual(keyRefused);
  expect(await answer(403, notThisModel, "anthropic/claude-sonnet-5.6")).toEqual(keyRefused);
});

test("an answer the provider gave but the proxy could not pass on is charged to the run as a conservative guess, and marked so the runner does not ask again", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-u', 'U', 'u', now())`.execute(t.db);
  await withOrg(t.db, "org-u", (tx) => setModelKey(tx, "org-u", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ula", name: "Ula", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-u", (tx) => createProject(tx, "org-u", config, keys));
  const run = await withOrg(t.db, "org-u", (tx) => startRun(tx, "org-u", project, keys, { budgetUsd: 5, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const spent = async () => (await withOrg(t.db, "org-u", (tx) => runSummary(tx, "org-u", run.id)))!.costUsd;
  const call = async (upstream: typeof fetch) => {
    const before = await spent();
    const res = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, fetch: upstream, retryBaseMs: 1 });
    return { status: res.status, error: ((await res.json()) as { error: unknown }).error, charged: Number(((await spent()) - before).toFixed(6)) };
  };
  const fullOutput = 16_000 * 1.2 / 1_000_000;
  const guessed = (charged: number) => charged >= fullOutput && charged < fullOutput + 0.0001;

  const unreadable = await call(async () => new Response("<html>ok</html>", { status: 200 }));
  expect(unreadable).toMatchObject({ status: 422, error: { code: 422, message: "the provider sent an unreadable answer", type: "answer_unusable" } });
  expect(guessed(unreadable.charged)).toBe(true);
  const tooLarge = await call(async () => { throw new FetchRefused("too_long", "the answer is too large", 200); });
  expect(tooLarge).toMatchObject({ status: 422, error: { code: 422, message: "the provider's answer was too large", type: "answer_unusable" } });
  expect(guessed(tooLarge.charged)).toBe(true);
  expect(await call(async () => { throw new FetchRefused("too_long", "the answer is too large", 500); })).toEqual({ status: 502, error: { code: 502, message: "the provider's answer was too large" }, charged: 0 });
  expect(await call(async () => { throw new FetchRefused("too_long", "the address is too long"); })).toEqual({ status: 502, error: { code: 502, message: "the provider could not be reached" }, charged: 0 });
  expect(await call(async () => new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) }), { status: 503 }))).toEqual({ status: 502, error: { code: 502, message: "the provider could not be reached" }, charged: 0 });
  const cutOff = await call(async () => new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) }), { status: 200 }));
  expect(cutOff).toMatchObject({ status: 502, error: { code: 502, message: "the provider could not be reached" } });
  expect(cutOff.error).not.toHaveProperty("type");
  expect(guessed(cutOff.charged)).toBe(true);

  expect(await call(async () => new Response("<html>Service Unavailable</html>", { status: 503 }))).toEqual({ status: 503, error: { code: 503, message: "the provider sent an unreadable answer" }, charged: 0 });
  expect(await call(async () => { throw new TypeError("fetch failed"); })).toEqual({ status: 502, error: { code: 502, message: "the provider could not be reached" }, charged: 0 });

  await sql`update runs set cost_usd = budget_usd - 0.01 where id = ${run.id}`.execute(t.db);
  expect(await call(async () => new Response("<html>ok</html>", { status: 200 }))).toMatchObject({ status: 422, error: { type: "answer_unusable" } });
  expect((await withOrg(t.db, "org-u", (tx) => runSummary(tx, "org-u", run.id)))!.status).toBe("stopped_budget");
  expect(await call(async () => new Response("{}", { status: 200 }))).toMatchObject({ status: 402, error: { type: "job_stopped" } });
});

test("a session interrupted by a runner shutdown goes back to the queue with its partial work forgotten, and the next runner finishes the run", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-s', 'S', 's', now())`.execute(t.db);
  await withOrg(t.db, "org-s", (tx) => setModelKey(tx, "org-s", { provider: "openrouter", key: ORG_KEY }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "priya", name: "Priya", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-s", (tx) => createProject(tx, "org-s", config, keys));
  const run = await withOrg(t.db, "org-s", (tx) => startRun(tx, "org-s", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  replies = [
    { ...toolReply("goal_status", { goal: "g", status: "failed", blockedBy: "product", note: "half way" }), delayMs: 0 },
    ...Array.from({ length: 4 }, () => ({ ...toolReply("note", { text: "still going" }), delayMs: 150 })),
  ];
  const stop = new AbortController();
  const first = workOnce({ ...worker(), flushMs: 5 }, stop.signal);
  await new Promise((r) => setTimeout(r, 400));
  stop.abort();
  expect(await first).toBe("done");
  const { rows: jobs } = await sql<{ status: string; token_hash: string | null }>`select status, token_hash from jobs where run_id = ${run.id}`.execute(t.db);
  expect(jobs).toEqual([{ status: "queued", token_hash: null }]);
  expect((await sql`select 1 from run_events where run_id = ${run.id}`.execute(t.db)).rows).toHaveLength(0);
  expect((await sql`select 1 from goal_outcomes where run_id = ${run.id}`.execute(t.db)).rows).toHaveLength(0);

  replies = [toolReply("goal_status", { goal: "g", status: "reached", note: "" }), toolReply("finish", { summary: "done" })];
  expect(await workOnce(worker())).toBe("done");
  const summary = await withOrg(t.db, "org-s", (tx) => runSummary(tx, "org-s", run.id));
  expect(summary).toMatchObject({ status: "succeeded" });
  expect(summary!.goals).toEqual([{ personaKey: "priya", goal: "g", status: "reached", note: "" }]);
  expect(summary!.jobs.map((j) => j.status)).toEqual(["succeeded"]);
});

test("a run on Trawler is paid with Trawler's key whether or not the workspace has one, recorded as Trawler-paid, and a refusal of that key names Trawler", async () => {
  const TRAWLER_KEY = "sk-or-v1-" + "t".repeat(64);
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-paid-by-us', 'P', 'paid-by-us', now())`.execute(t.db);
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ida", name: "Ida", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-paid-by-us", (tx) => createProject(tx, "org-paid-by-us", config, keys));
  const run = await withOrg(t.db, "org-paid-by-us", (tx) => startRun(tx, "org-paid-by-us", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/agent", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "openrouter", paidBy: "trawler" }));
  const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
  expect(job.runId).toBe(run.id);
  const call = (trawlerKey?: string) =>
    handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, trawlerKey, retryBaseMs: 1 });
  const error = async (res: Response) => ((await res.json()) as { error: unknown }).error;

  seen.length = 0;
  const unpaid = await call();
  expect(unpaid.status).toBe(402);
  expect(await error(unpaid)).toEqual({ code: 402, message: "Trawler cannot pay for model calls on this server" });
  expect(seen).toHaveLength(0);
  const calledAt = async () => (await sql<{ model_called_at: Date | null }>`select model_called_at from first_runs_on_us where run_id = ${run.id}`.execute(t.db)).rows[0]!.model_called_at;
  expect(await calledAt()).toBeNull();

  replies = [textReply("ok")];
  expect((await call(TRAWLER_KEY)).status).toBe(200);
  expect(await calledAt()).not.toBeNull();
  await withOrg(t.db, "org-paid-by-us", (tx) => setModelKey(tx, "org-paid-by-us", { provider: "anthropic", key: "sk-ant-api03-" + "w".repeat(80) }, "u", keys));
  replies = [textReply("ok")];
  expect((await call(TRAWLER_KEY)).status).toBe(200);
  expect(seen.map((s) => s.auth)).toEqual([`Bearer ${TRAWLER_KEY}`, `Bearer ${TRAWLER_KEY}`]);
  expect(seen[0]!.body).toMatchObject({ usage: { include: true }, provider: { data_collection: "deny", allow_fallbacks: true } });
  const recorded = await sql<{ paid_by: string; cost_usd: string }>`select paid_by, cost_usd from llm_usage where run_id = ${run.id}`.execute(t.db);
  expect(recorded.rows).toEqual([{ paid_by: "trawler", cost_usd: "0.001000" }, { paid_by: "trawler", cost_usd: "0.001000" }]);

  replies = [upstreamError(400, `this request was sent with ${TRAWLER_KEY}`)];
  const explained = (await error(await call(TRAWLER_KEY))) as { message: string };
  expect(explained.message).toContain("this request was sent with");
  expect(explained.message).not.toContain(TRAWLER_KEY);
  vi.mocked(logError).mockClear();
  replies = [upstreamError(401, "User not found.")];
  const refused = await call(TRAWLER_KEY);
  expect(await error(refused)).toEqual({ code: 402, message: "the provider refused Trawler's key; this run cannot go on, and Trawler has been told" });
  replies = [upstreamError(402, "Insufficient credits.")];
  expect(await error(await call(TRAWLER_KEY))).toEqual({ code: 402, message: "Trawler's model account is out of credits; this run cannot go on, and Trawler has been told" });
  expect(vi.mocked(logError).mock.calls.map(([message, fields]) => [message, fields?.runId])).toEqual([["the provider refused Trawler's model key", run.id], ["Trawler's model account is out of credits", run.id]]);
  await sql`update jobs set status = 'succeeded' where id = ${job.jobId}`.execute(t.db);
  await sql`update runs set status = 'succeeded' where id = ${run.id}`.execute(t.db);
});

test("a first run on Trawler whose calls Trawler's provider refused without charging keeps its allowance, and gets it back when it ends; a call that may have been charged uses it", async () => {
  const TRAWLER_KEY = "sk-or-v1-" + "t".repeat(64);
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-unpaid', 'U', 'unpaid', now())`.execute(t.db);
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ida", name: "Ida", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const project = await withOrg(t.db, "org-unpaid", (tx) => createProject(tx, "org-unpaid", config, keys));
  const start = () => withOrg(t.db, "org-unpaid", (tx) => startRun(tx, "org-unpaid", project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/agent", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "openrouter", paidBy: "trawler" }));
  const claim = async (runId: string) => {
    const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
    expect(job.runId).toBe(runId);
    return job as { token: string; jobId: string };
  };
  const call = (token: string, model = "m/agent") =>
    handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, trawlerKey: TRAWLER_KEY, retryBaseMs: 1, attempts: 1 });
  const allowance = async () => (await sql<{ run_id: string; model_called_at: Date | null }>`select run_id, model_called_at from first_runs_on_us where org_id = 'org-unpaid'`.execute(t.db)).rows;
  const stop = async (runId: string) => {
    await sql`update jobs set status = 'succeeded' where run_id = ${runId} and status = 'leased'`.execute(t.db);
    await withOrg(t.db, "org-unpaid", (tx) => cancelRun(tx, "org-unpaid", runId, "stopped"));
  };

  const refused = await start();
  const job = await claim(refused.id);
  replies = [upstreamError(402, "Insufficient credits.")];
  expect((await call(job.token)).status).toBe(402);
  replies = [upstreamError(401, "User not found.")];
  expect((await call(job.token)).status).toBe(402);
  expect((await call(job.token, "openai/gpt-5-pro")).status).toBe(400);
  expect(await allowance()).toEqual([{ run_id: refused.id, model_called_at: null }]);
  await stop(refused.id);
  expect(await allowance()).toEqual([]);

  const stoppedMidCall = await start();
  const inFlight = await claim(stoppedMidCall.id);
  const stopThenRefuse: typeof fetch = async () => {
    await withOrg(t.db, "org-unpaid", (tx) => cancelRun(tx, "org-unpaid", stoppedMidCall.id, "stopped"));
    return new Response(JSON.stringify({ error: { code: 402, message: "Insufficient credits." } }), { status: 402, headers: { "content-type": "application/json" } });
  };
  const midCall = await handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${inFlight.token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, trawlerKey: TRAWLER_KEY, retryBaseMs: 1, attempts: 1, fetch: stopThenRefuse });
  expect(midCall.status).toBe(402);
  expect(await allowance()).toEqual([]);
  await sql`update jobs set status = 'succeeded' where id = ${inFlight.jobId}`.execute(t.db);

  const timedOut = await start();
  const slow = await claim(timedOut.id);
  replies = [upstreamError(503, "busy")];
  expect((await call(slow.token)).status).toBe(503);
  expect(await allowance()).toEqual([{ run_id: timedOut.id, model_called_at: null }]);
  const callWith = (token: string, fetchImpl: typeof fetch, signal?: AbortSignal) =>
    handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, trawlerKey: TRAWLER_KEY, retryBaseMs: 1, attempts: 1, fetch: fetchImpl });
  const timeout = await callWith(slow.token, async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); });
  expect(timeout.status).toBe(504);
  replies = [upstreamError(503, "busy")];
  expect((await call(slow.token)).status).toBe(503);
  await stop(timedOut.id);
  expect(await allowance()).toEqual([{ run_id: timedOut.id, model_called_at: expect.any(Date) }]);
});

test("a first call on Trawler that the runner hung up on, or whose answer broke off after the provider charged, uses the allowance", async () => {
  const TRAWLER_KEY = "sk-or-v1-" + "t".repeat(64);
  const orgs = ["org-hung-up", "org-broke-off"];
  for (const org of orgs) await sql`insert into organization (id, name, slug, "createdAt") values (${org}, ${org}, ${org}, now())`.execute(t.db);
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ida", name: "Ida", brief: "b" }], goals: [{ id: "g", instruction: "x" }] });
  const runOn = async (org: string) => {
    const project = await withOrg(t.db, org, (tx) => createProject(tx, org, config, keys));
    const run = await withOrg(t.db, org, (tx) => startRun(tx, org, project, keys, { budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/agent", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "openrouter", paidBy: "trawler", price: { promptUsdPerMtok: 0.3, completionUsdPerMtok: 1.2 } }));
    const job = await (await handleClaim(new Request(`${base}/api/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${runnerToken}`, "x-trawler-protocol": "8" } }), deps)).json();
    expect(job.runId).toBe(run.id);
    return { run, job: job as { token: string; jobId: string } };
  };
  const callWith = (token: string, fetchImpl: typeof fetch, signal?: AbortSignal) =>
    handleChatCompletions(new Request(`${base}/api/llm/v1/chat/completions`, { method: "POST", signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m/agent", messages: [] }) }), { db: t.db, keys, openRouterUrl: openRouterBase, trawlerKey: TRAWLER_KEY, retryBaseMs: 1, attempts: 1, fetch: fetchImpl });
  const ended = async (org: string, runId: string, jobId: string) => {
    await sql`update jobs set status = 'succeeded' where id = ${jobId}`.execute(t.db);
    await withOrg(t.db, org, (tx) => cancelRun(tx, org, runId, "stopped"));
    return (await sql<{ n: string }>`select count(*) as n from first_runs_on_us where org_id = ${org}`.execute(t.db)).rows[0]!.n;
  };

  const hungUp = await runOn("org-hung-up");
  const hangUp = new AbortController();
  const aborted = await callWith(hungUp.job.token, async () => { hangUp.abort(); throw new Error("aborted"); }, hangUp.signal);
  expect(aborted.status).toBe(499);
  expect(await ended("org-hung-up", hungUp.run.id, hungUp.job.jobId)).toBe("1");

  const brokeOff = await runOn("org-broke-off");
  const breaking = await callWith(brokeOff.job.token, async () => new Response(new ReadableStream({ start: (c) => c.error(new Error("connection reset")) }), { status: 200 }));
  expect(breaking.status).toBe(502);
  expect(await ended("org-broke-off", brokeOff.run.id, brokeOff.job.jobId)).toBe("1");
});

test("when the run's model declines a person, the proxy lets its stand-in play them and the job names it", async () => {
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "Save an invoice." }] });
  const project = await withOrg(t.db, "org-a", (tx) => createProject(tx, "org-a", config, keys));
  const run = await withOrg(t.db, "org-a", (tx) => startRun(tx, "org-a", project, keys, { budgetUsd: 1, agentModel: "anthropic/claude-sonnet-5.6", judgeModel: "m/judge", maxSteps: 10, replaySteps: 10, createdBy: "u" }));
  replies = [
    { ...textReply(""), choices: [{ index: 0, finish_reason: "content_filter", message: { role: "assistant", content: "" } }] },
    toolReply("goal_status", { goal: "g", status: "reached", note: "saved" }),
    toolReply("finish", { summary: "done" }),
  ];
  seen.length = 0;
  expect(await workOnce(worker())).toBe("done");
  expect(seen.map((c) => c.body.model)).toEqual(["anthropic/claude-sonnet-5.6", "anthropic/claude-sonnet-5", "anthropic/claude-sonnet-5"]);
  const summary = await withOrg(t.db, "org-a", (tx) => runSummary(tx, "org-a", run.id));
  expect(summary!.goals).toEqual([expect.objectContaining({ goal: "g", status: "reached" })]);
  const { rows } = await sql<{ model: string }>`select usage->>'model' as model from jobs where run_id = ${run.id}`.execute(t.db);
  expect(rows).toEqual([{ model: "anthropic/claude-sonnet-5" }]);
});

test("on a direct Anthropic key a run speaks the Messages API, marks its history for the cache, pays each kind of token its own price, and still brings in the stand-in", async () => {
  await sql`insert into organization (id, name, slug, "createdAt") values ('org-ant', 'Ant', 'ant', now())`.execute(t.db);
  const key = "sk-ant-api03-" + "z".repeat(80);
  await withOrg(t.db, "org-ant", (tx) => setModelKey(tx, "org-ant", { provider: "anthropic", key }, "u", keys));
  const config = ProjectConfigSchema.parse({ name: "Acme", targetUrl: "https://app.acme.test/", personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "Save an invoice." }] });
  const project = await withOrg(t.db, "org-ant", (tx) => createProject(tx, "org-ant", config, keys));
  const run = await withOrg(t.db, "org-ant", (tx) => startRun(tx, "org-ant", project, keys, { budgetUsd: 1, agentModel: "claude-sonnet-5-6", judgeModel: "claude-sonnet-5-6", maxSteps: 10, replaySteps: 10, createdBy: "u", provider: "anthropic", price: { promptUsdPerMtok: 2, completionUsdPerMtok: 10 } }));
  const says = (model: string, name: string, input: unknown) => ({ id: "msg", type: "message", role: "assistant", model, stop_reason: "tool_use", content: [{ type: "tool_use", id: `toolu_${name}`, name, input }], usage: { input_tokens: 100, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 10_000, output_tokens: 20 } });
  replies = [
    says("claude-sonnet-5-6", "browser_snapshot", {}),
    { id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: "refusal", content: [], usage: { input_tokens: 100, output_tokens: 1 } },
    says("claude-sonnet-5", "goal_status", { goal: "g", status: "reached", note: "saved" }),
    says("claude-sonnet-5", "finish", { summary: "done" }),
  ];
  seen.length = 0;
  expect(await workOnce(worker())).toBe("done");
  expect(seen.map((c) => [c.url, c.key, c.auth, c.body.model])).toEqual(["claude-sonnet-5-6", "claude-sonnet-5-6", "claude-sonnet-5", "claude-sonnet-5"].map((model) => ["/api/v1/messages", key, undefined, model]));
  const marks = seen.map((c) => JSON.stringify(c.body).split('"cache_control"').length - 1);
  expect(marks).toEqual([1, 1, 1, 2]);
  expect(JSON.stringify((seen[1]!.body.messages as unknown[]).at(-1))).toContain('"tool_use_id":"toolu_browser_snapshot"');
  const spent = await sql<{ model: string; input_tokens: number; cost_usd: string }>`select model, input_tokens, cost_usd from llm_usage where run_id = ${run.id} order by id`.execute(t.db);
  expect(spent.rows.map((r) => [r.model, Number(r.input_tokens), Number(r.cost_usd)])).toEqual([["claude-sonnet-5-6", 11_100, 0.0039], ["claude-sonnet-5-6", 100, 0.00021], ["claude-sonnet-5", 11_100, 0.0049], ["claude-sonnet-5", 11_100, 0.0049]]);
  expect((await withOrg(t.db, "org-ant", (tx) => runSummary(tx, "org-ant", run.id)))!.goals).toEqual([expect.objectContaining({ goal: "g", status: "reached" })]);
});
