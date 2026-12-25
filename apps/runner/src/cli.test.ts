import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tool } from "ai";
import { expect, test } from "vitest";
import YAML from "yaml";
import { z } from "zod";
import { scriptedModel, text, toolCall } from "../../../packages/core/src/testing.ts";
import { fetchPage, runCli, type CliDeps } from "./cli.ts";
import type { LogFields } from "./worker.ts";
import { startEgressProxy } from "./egress-proxy.ts";
import { startLocalEgress } from "./local-egress.ts";
import net from "node:net";

const connectThrough = (port: number, target: string) =>
  new Promise<string>((resolveAnswer) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    socket.once("data", (data) => (socket.destroy(), resolveAnswer(data.toString().split("\r\n")[0]!)));
    socket.once("error", (err) => resolveAnswer(String((err as NodeJS.ErrnoException).code)));
  });

function deps(over: Partial<CliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const d: CliDeps = {
    env: { OPENROUTER_API_KEY: "sk-test" },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    model: () => scriptedModel([]),
    fetchText: async () => "<h1>Acme</h1>",
    openBrowser: async () => ({ tools: {}, fillField: async () => "typed", screenshot: async () => null, pageUrl: () => null, close: async () => {} }),
    runsRoot: mkdtempSync(join(tmpdir(), "runs-")),
    ...over,
  };
  return { d, out, err };
}

test("a missing OPENROUTER_API_KEY exits 2 with a clear message", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  for (const argv of [["setup", "https://a.test"], ["run", "--config", join(dir, "p.yaml")]]) {
    const { d, err } = deps({ env: { OPENROUTER_API_KEY: "  " } });
    expect(await runCli(argv, d)).toBe(2);
    expect(err.join("\n")).toMatch(/OPENROUTER_API_KEY is not set/);
  }
});

test("bad usage exits 2 with the usage text", async () => {
  for (const argv of [[], ["fly"], ["setup"], ["run"], ["run", "--config", "x.yaml", "--budget", "-1"], ["run", "--config", "x.yaml", "--max-steps", "2.5"], ["run", "--nope"]]) {
    const { d, err } = deps();
    expect(await runCli(argv, d)).toBe(2);
    expect(err.join("\n")).toContain("Usage:");
  }
});

test("an invalid project file exits 2 and names the problem", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "ftp://a.test", personas: [], goals: [] }));
  const { d, err } = deps();
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], d)).toBe(2);
  expect(err.join("\n")).toMatch(/targetUrl/);
});

test("a project file that is missing or cannot be read exits 2 and says which", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  const missing = deps();
  expect(await runCli(["run", "--config", join(dir, "nope.yaml")], missing.d)).toBe(2);
  expect(missing.err.join("\n")).toContain(`${join(dir, "nope.yaml")} does not exist`);
  const folder = deps();
  expect(await runCli(["run", "--config", dir], folder.d)).toBe(2);
  expect(folder.err.join("\n")).toContain(`${dir} could not be read (EISDIR)`);
});

test("setup writes a project file the run command accepts", async () => {
  const proposal = {
    name: "Acme", description: "Invoices.",
    personas: [{ id: "ana", name: "Ana", brief: "You invoice.", signsIn: false, goals: [{ id: "sign-up", instruction: "Get in." }] }],
    playOrder: [],
  };
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  const file = join(dir, "p.yaml");
  const { d, out } = deps({ model: () => scriptedModel([text(JSON.stringify(proposal))]) });
  expect(await runCli(["setup", "https://app.acme.test/", "-o", file], d)).toBe(0);
  expect(out.join("\n")).toMatch(/1 personas, 1 goals/);
  expect(YAML.parse(readFileSync(file, "utf8"))).toMatchObject({ name: "Acme", targetUrl: "https://app.acme.test/", allowedOrigins: ["https://app.acme.test"] });

  const agent = scriptedModel([toolCall("goal_status", { goal: "sign-up", status: "reached", note: "" }), toolCall("finish", { summary: "done" })]);
  const run = deps({ model: () => agent });
  expect(await runCli(["run", "--config", file, "--budget", "1"], run.d)).toBe(0);
  const [runDir] = readdirSync(run.d.runsRoot);
  const root = join(run.d.runsRoot, runDir!);
  expect(readdirSync(root).sort()).toEqual(["events.jsonl", "report.md", "summary.json"]);
  expect(readFileSync(join(root, "report.md"), "utf8")).toMatch(/# Acme[\s\S]*sign-up: reached/);
  expect(run.err.join("\n")).toMatch(/role:ana finished \(finish\)/);
});

test("an unreadable product page is an error, not a crash", async () => {
  const { d, err } = deps({ fetchText: async () => { throw new Error("HTTP 404"); } });
  expect(await runCli(["setup", "https://a.test/"], d)).toBe(1);
  expect(err.join("\n")).toMatch(/could not read https:\/\/a\.test\/: HTTP 404/);
});

test("a broken YAML file exits 2 without printing its lines", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), "name: A\naccounts:\n  - ref: a\n    password: hunter22: secret\n");
  const { d, err } = deps();
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], d)).toBe(2);
  expect(err.join("\n")).toMatch(/line 4/);
  expect(err.join("\n")).not.toContain("hunter22");
});

test("setup does not overwrite an existing project file unless forced", async () => {
  const proposal = { name: "Acme", description: "x", personas: [{ id: "ana", name: "Ana", brief: "b", signsIn: false, goals: [{ id: "g", instruction: "Get in." }] }], playOrder: [] };
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  const file = join(dir, "p.yaml");
  writeFileSync(file, "keep: me\n");
  const first = deps({ model: () => scriptedModel([text(JSON.stringify(proposal))]) });
  expect(await runCli(["setup", "https://a.test/", "-o", file], first.d)).toBe(2);
  expect(first.err.join("\n")).toMatch(/already exists/);
  expect(readFileSync(file, "utf8")).toBe("keep: me\n");
  const forced = deps({ model: () => scriptedModel([text(JSON.stringify(proposal))]) });
  expect(await runCli(["setup", "https://a.test/", "-o", file, "--force"], forced.d)).toBe(0);
  expect(readFileSync(file, "utf8")).toContain("Acme");
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("an address that is not http(s) is a usage error", async () => {
  const { d } = deps();
  expect(await runCli(["setup", "ftp://a.test/"], d)).toBe(2);
});

test("a run in which every role failed exits 1 but still writes the report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  const run = deps({ openBrowser: async () => { throw new Error("no chromium"); } });
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], run.d)).toBe(1);
  const [runDir] = readdirSync(run.d.runsRoot);
  expect(readdirSync(join(run.d.runsRoot, runDir!))).toContain("report.md");
});

test("a run whose test account the product refuses exits 1 and says which account to check", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({
    name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b", accountRef: "acct" }], goals: [{ id: "g", instruction: "x" }],
    accounts: [{ ref: "acct", username: "p@a.test", password: "correct-horse-battery" }],
  }));
  const run = deps({ model: () => scriptedModel([
    toolCall("sign_in", { account: "acct", usernameField: "e1", passwordField: "e2" }),
    toolCall("report_sign_in", { outcome: "refused", observed: "Username and password do not match" }),
  ]) });
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], run.d)).toBe(1);
  expect(run.err.join("\n")).toContain("The product refused the username and password of p@a.test: Username and password do not match. Check that account in the project file and run again.");
});

test("run --second-round asks for more goals after the people's sessions, and run without it does not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  const seeing = { content: [{ type: "text", text: "### Page\n- Page URL: https://a.test/\n### Snapshot\n```yaml\n- heading \"Home\"\n```" }] };
  const session = [toolCall("browser_snapshot", {}), toolCall("goal_status", { goal: "g", status: "reached", note: "" }), toolCall("finish", { summary: "done" })];
  const browser = async () => ({ tools: { browser_snapshot: tool({ inputSchema: z.object({}), execute: async () => seeing }) }, fillField: async () => "typed" as const, screenshot: async () => null, pageUrl: () => null, close: async () => {} });
  const egress = async () => startLocalEgress({ resolve: async () => Promise.reject(new Error("ENOTFOUND")) });
  const plain = scriptedModel(session);
  const without = deps({ model: () => plain, startLocalEgress: egress, openBrowser: browser });
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], without.d)).toBe(0);
  expect(plain.doGenerateCalls).toHaveLength(3);

  const asked = scriptedModel([...session, text(JSON.stringify({ goals: [{ id: "more", instruction: "Try the heading.", personaId: "p" }] })), toolCall("goal_status", { goal: "more", status: "reached", note: "" }), toolCall("finish", { summary: "done" })]);
  const withIt = deps({ model: () => asked, startLocalEgress: egress, openBrowser: browser });
  expect(await runCli(["run", "--config", join(dir, "p.yaml"), "--second-round"], withIt.d)).toBe(0);
  expect(asked.doGenerateCalls).toHaveLength(6);
  expect(withIt.err.join("\n")).toContain("plan:second-round");
});

test("run --together has one lead play everybody after the people's sessions, and run without it does not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }, { id: "q", name: "Q", brief: "b" }], goals: [{ id: "g", instruction: "x", personaId: "p" }, { id: "h", instruction: "y", personaId: "q" }] }));
  const played = (goal: string) => [toolCall("goal_status", { goal, status: "reached", note: "" }), toolCall("finish", { summary: "done" })];
  const browser = async () => ({ tools: { browser_snapshot: tool({ inputSchema: z.object({}), execute: async () => "a page" }) }, fillField: async () => "typed" as const, screenshot: async () => null, pageUrl: () => null, close: async () => {} });
  const egress = async () => startLocalEgress({ resolve: async () => Promise.reject(new Error("ENOTFOUND")) });
  const alone = scriptedModel([...played("g"), ...played("h")]);
  const without = deps({ model: () => alone, startLocalEgress: egress, openBrowser: browser });
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], without.d)).toBe(0);
  expect(without.err.join("\n")).not.toContain("together");

  const joined = scriptedModel([...played("g"), ...played("h"), toolCall("act_as", { person: "Q" }), toolCall("finish", { summary: "done" })]);
  const withIt = deps({ model: () => joined, startLocalEgress: egress, openBrowser: browser });
  expect(await runCli(["run", "--config", join(dir, "p.yaml"), "--together"], withIt.d)).toBe(0);
  expect(withIt.err.join("\n")).toContain("together finished (finish), 2 steps");
});

test("run passes --judge-model, --headed and the budget through, and browses through its own egress proxy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  const models: string[] = [];
  const headless: boolean[] = [];
  const proxies: unknown[] = [];
  const answers: string[] = [];
  let egressClosed = 0;
  const agent = scriptedModel([toolCall("goal_status", { goal: "g", status: "reached", note: "" }), toolCall("finish", { summary: "done" })]);
  const run = deps({
    model: (id) => (models.push(id), agent),
    startLocalEgress: async () => {
      const egress = await startLocalEgress({ resolve: async () => Promise.reject(new Error("ENOTFOUND")) });
      return { ...egress, close: () => (egressClosed++, egress.close()) };
    },
    openBrowser: async (o) => {
      headless.push(o.headless);
      proxies.push(o.proxy);
      const port = Number(new URL(o.proxy!.server).port);
      for (const target of ["a.test:443", "elsewhere.test:443"]) answers.push(await connectThrough(port, target));
      return { tools: {}, fillField: async () => "typed", screenshot: async () => null, pageUrl: () => null, close: async () => {} };
    },
  });
  expect(await runCli(["run", "--config", join(dir, "p.yaml"), "--model", "m/a", "--judge-model", "m/j", "--headed"], run.d)).toBe(0);
  expect(answers).toEqual(["HTTP/1.1 502 Bad Gateway", "HTTP/1.1 403 Forbidden"]);
  expect(egressClosed).toBe(1);
  expect(await connectThrough(Number(new URL((proxies[0] as { server: string }).server).port), "a.test:443")).toBe("ECONNREFUSED");
  expect(models).toEqual(["m/a", "m/j"]);
  expect(headless).toEqual([false]);
  expect(proxies).toEqual([{ server: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) }]);
  const [runDir] = readdirSync(run.d.runsRoot);
  expect(JSON.parse(readFileSync(join(run.d.runsRoot, runDir!, "summary.json"), "utf8"))).toMatchObject({ agentModel: "m/a", judgeModel: "m/j" });
  expect(await runCli(["run", "--config", join(dir, "p.yaml"), "--budget", "0"], deps().d)).toBe(2);
});

test("help works on every command", async () => {
  for (const argv of [["--help"], ["run", "--help"], ["setup", "--help"]]) {
    const { d, out } = deps();
    expect(await runCli(argv, d)).toBe(0);
    expect(out.join("\n")).toContain("Usage:");
  }
});

test("fetchPage stops reading at its size cap and refuses error pages", async () => {
  const { createServer } = await import("node:http");
  let sentAtClose = 0;
  const server = createServer((req, res) => {
    if (req.url === "/missing") {
      res.statusCode = 404;
      return res.end("nope");
    }
    res.setHeader("content-type", "text/html");
    const chunk = "a".repeat(64 * 1024);
    let sent = 0;
    const pump = () => {
      while (sent < 50 * 1024 * 1024) {
        sent += chunk.length;
        if (!res.write(chunk)) return res.once("drain", pump);
      }
      res.end();
    };
    res.on("close", () => {
      sentAtClose = sent;
      sent = Infinity;
    });
    pump();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const page = await fetchPage(`http://127.0.0.1:${port}/big`);
    expect(page.length).toBeLessThanOrEqual(2_000_000);
    expect(page.length).toBeGreaterThan(1_000_000);
    await new Promise((r) => setTimeout(r, 200));
    expect(sentAtClose).toBeGreaterThan(0);
    expect(sentAtClose).toBeLessThan(20 * 1024 * 1024);
    await expect(fetchPage(`http://127.0.0.1:${port}/missing`)).rejects.toThrow(/HTTP 404/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("the installed command works from any directory", async () => {
  const { execFileSync } = await import("node:child_process");
  const bin = join(import.meta.dirname, "..", "bin", "trawler-runner.js");
  const out = execFileSync(process.execPath, [bin, "--help"], { cwd: mkdtempSync(join(tmpdir(), "elsewhere-")), encoding: "utf8" });
  expect(out).toContain("Usage:");
});

test("setup passes a focus through to the proposal", async () => {
  const proposal = { name: "Acme", description: "x", personas: [{ id: "ana", name: "Ana", brief: "b", signsIn: false, goals: [{ id: "g", instruction: "Get in." }] }], playOrder: [] };
  const model = scriptedModel([text(JSON.stringify(proposal))]);
  const { d } = deps({ model: () => model });
  expect(await runCli(["setup", "https://a.test/", "-o", join(mkdtempSync(join(tmpdir(), "cfg-")), "p.yaml"), "--focus", "the invite flow"], d)).toBe(0);
  expect(JSON.stringify(model.doGenerateCalls[0]!.prompt)).toContain("the invite flow");
});

test("work hands the browser's screenshots and page address to the job, so a finding's screenshot is uploaded and the finding names its page", async () => {
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const uploads: Array<{ path: string; type: string | null }> = [];
  const sent: string[] = [];
  const controlPlane = (async (url: string | URL, init?: RequestInit) => {
    const { pathname, search } = new URL(String(url));
    if (pathname === "/api/runner/claim") return Response.json(job);
    if (pathname.endsWith("/events")) {
      sent.push(String(init?.body ?? ""));
      return Response.json({ cancel: false });
    }
    if (pathname.endsWith("/artifacts")) {
      uploads.push({ path: pathname + search, type: new Headers(init?.headers).get("content-type") });
      return Response.json({ id: "33333333-3333-4333-8333-333333333333" }, { status: 201 });
    }
    return Response.json({ ok: true });
  }) as typeof fetch;
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const { d } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40) },
    fetchImpl: controlPlane,
    model: () => scriptedModel([
      toolCall("browser_snapshot", {}),
      toolCall("submit_finding", { kind: "defect", goal: "g", title: "Broken", observed: "500", reproduction: ["Open /", "Click Save"], severity: "high" }),
      toolCall("goal_status", { goal: "g", status: "failed", blockedBy: "product", note: "500" }),
      toolCall("finish", { summary: "done" }),
    ]),
    openBrowser: async () => ({ tools: { browser_snapshot: tool({ inputSchema: z.object({}), execute: async () => "the page" }) }, fillField: async () => "typed", screenshot: async () => ({ bytes: png, contentType: "image/png" as const }), pageUrl: () => "https://a.test/save?token=t0ps3cr3t", close: async () => {} }),
    startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => {} }),
  });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
  expect(uploads).toEqual([{ path: `/api/jobs/${job.jobId}/artifacts?kind=screenshot&finding=f1`, type: "image/png" }]);
  const finding = sent.flatMap((body) => (JSON.parse(body) as { events: Array<{ type: string; finding?: { url?: string } }> }).events).find((e) => e.type === "finding");
  expect(finding?.finding?.url).toBe("https://a.test/save?token=%E2%80%A2%E2%80%A2%E2%80%A2");
});

const LOOK_VALUES: Array<[string | undefined, boolean]> = [
  ["1", true], [undefined, false], ["0", false], ["", false],
  ["https://a.test", true], ["https://other.test, https://a.test/shop", true], ["https://other.test", false], ["http://a.test", false],
];

test.each(LOOK_VALUES)("work lets people look at the page as a picture when TRAWLER_LOOK is 1 or names the target's origin (%j: %s)", async (value, looks) => {
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const controlPlane = (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") return Response.json(job);
    if (path.endsWith("/events")) return Response.json({ cancel: false });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const agent = scriptedModel([toolCall("goal_status", { goal: "g", status: "reached", note: "" }), toolCall("finish", { summary: "done" })]);
  const { d } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), ...(value === undefined ? {} : { TRAWLER_LOOK: value }) },
    fetchImpl: controlPlane,
    model: () => agent,
    openBrowser: async () => ({ tools: {}, fillField: async () => "typed", screenshot: async () => ({ bytes: new Uint8Array([1]), contentType: "image/png" as const }), pageUrl: () => null, close: async () => {} }),
    startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => {} }),
  });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
  expect(agent.doGenerateCalls[0]!.tools!.map((t) => t.name).includes("look_at_page")).toBe(looks);
  expect(JSON.stringify(agent.doGenerateCalls[0]!.prompt).includes("call look_at_page")).toBe(looks);
});

test.each(LOOK_VALUES)("run lets people look at the page as a picture when TRAWLER_LOOK is 1 or names the target's origin (%j: %s)", async (value, looks) => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  const agent = scriptedModel([toolCall("goal_status", { goal: "g", status: "reached", note: "" }), toolCall("finish", { summary: "done" })]);
  const { d } = deps({
    env: { OPENROUTER_API_KEY: "sk-test", ...(value === undefined ? {} : { TRAWLER_LOOK: value }) },
    model: () => agent,
    openBrowser: async () => ({ tools: {}, fillField: async () => "typed", screenshot: async () => ({ bytes: new Uint8Array([1]), contentType: "image/png" as const }), pageUrl: () => null, close: async () => {} }),
  });
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], d)).toBe(0);
  expect(agent.doGenerateCalls[0]!.tools!.map((t) => t.name).includes("look_at_page")).toBe(looks);
});

test.each(["true", " 1", "a.test", "https://a.test,", "ftp://a.test"])("work and run refuse a TRAWLER_LOOK that is neither 1, 0 nor a list of origins (%j)", async (value) => {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  writeFileSync(join(dir, "p.yaml"), YAML.stringify({ name: "A", targetUrl: "https://a.test", personas: [{ id: "p", name: "P", brief: "b" }], goals: [{ id: "g", instruction: "x" }] }));
  let browsers = 0;
  const { d, err } = deps({ env: { OPENROUTER_API_KEY: "sk-test", TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_LOOK: value }, openBrowser: async () => { browsers++; throw new Error("no browser"); } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(2);
  expect(await runCli(["run", "--config", join(dir, "p.yaml")], d)).toBe(2);
  expect(err.join("\n")).toContain("TRAWLER_LOOK must be 1, 0 or a comma-separated list of target origins");
  expect(browsers).toBe(0);
});

test.each([["{not json", "not valid JSON"], [JSON.stringify({ Ana: { username: "ana", password: 5 } }), "must map each person"], [JSON.stringify({ Ana: "shared-secret-pass" }), "must map each person"], ["{}", "between 1 and"]])("work refuses a TRAWLER_ACCOUNTS_FILE it cannot use without printing what is in it (%#)", async (content, message) => {
  const file = join(mkdtempSync(join(tmpdir(), "acc-")), "accounts.json");
  writeFileSync(file, content);
  const { d, err } = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_ACCOUNTS_FILE: file } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(2);
  expect(err.join("\n")).toContain(message);
  expect(err.join("\n")).not.toContain("shared-secret-pass");
});

test("work refuses to send the runner token over plain http to another machine", async () => {
  const { d, err } = deps({ env: { OPENROUTER_API_KEY: "k", TRAWLER_RUNNER_TOKEN: "t".repeat(40) } });
  expect(await runCli(["work", "--control-plane", "http://cp.example.com"], d)).toBe(2);
  expect(err.join("\n")).toMatch(/https/);
});

test("work starts reporting with the runner token, reports a failed job with its ids and masks with its secrets, logs JSON lines when asked, and closes reporting at the end", async () => {
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const controlPlane = (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") return Response.json(job);
    if (path.endsWith("/events")) return Response.json({ cancel: false });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const env = { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_LOG_FORMAT: "json" };
  const started: Array<[unknown, string[]]> = [];
  const reports: Array<[string, LogFields]> = [];
  const masked: string[] = [];
  let closed = false;
  const { d, out, err } = deps({
    env,
    fetchImpl: controlPlane,
    openBrowser: async () => { throw new Error("no chromium"); },
    startReporting: async (reportingEnv, secrets) => {
      started.push([reportingEnv, secrets]);
      return {
        report: (message, fields) => void reports.push([message, fields]),
        maskWith: (scrubber) => void masked.push(scrubber.scrub(`token ${job.token}`)),
        close: async () => { closed = true; },
      };
    },
  });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
  expect(started).toEqual([[env, ["t".repeat(40)]]]);
  expect(reports).toEqual([[expect.stringContaining("finished (error): no chromium"), { jobId: job.jobId, runId: job.runId, kind: "role_session" }]]);
  expect(masked).toEqual(["token •••"]);
  expect(closed).toBe(true);
  expect(JSON.parse(out[0]!)).toMatchObject({ level: "info", msg: expect.stringContaining("started"), job_id: job.jobId, run_id: job.runId });
  expect(JSON.parse(err.at(-1)!)).toMatchObject({ level: "error", msg: expect.stringContaining("no chromium"), job_id: job.jobId });
});

test("in work mode with an egress proxy, each browser gets its own proxy session, and what the proxy refused becomes blocked requests", async () => {
  const launchers: Array<string | undefined> = [];
  const timeline: string[] = [];
  const downloads: Array<{ path: string; mode: string }> = [];
  const sharedDownloads = mkdtempSync(join(tmpdir(), "shared-downloads-"));
  const egressToken = "egress-token-".padEnd(40, "x");
  const proxy = await startEgressProxy({ token: egressToken });
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const events: Array<{ type: string; url?: string }> = [];
  const controlPlane = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") return Response.json(job);
    if (path.endsWith("/events")) {
      events.push(...(JSON.parse(String(init?.body)).events as typeof events));
      return Response.json({ cancel: false });
    }
    return Response.json({ ok: true });
  }) as typeof fetch;
  const proxies: unknown[] = [];
  const tryPrivate = (server: string) =>
    new Promise<void>((resolveTry) => {
      const { port } = new URL(server);
      const socket = net.connect(Number(port), "127.0.0.1", () => socket.write("CONNECT 169.254.169.254:443 HTTP/1.1\r\nHost: 169.254.169.254:443\r\n\r\n"));
      socket.on("data", () => socket.destroy());
      socket.on("close", () => resolveTry());
    });
  const { d } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_EGRESS_PROXY: `http://127.0.0.1:${proxy.port}`, TRAWLER_EGRESS_TOKEN: egressToken, TRAWLER_BROWSER_LAUNCHER: "/usr/local/bin/trawler-chromium", TRAWLER_BROWSER_DOWNLOADS: sharedDownloads },
    fetchImpl: controlPlane,
    model: () => scriptedModel([toolCall("goal_status", { goal: "g", status: "failed", blockedBy: "product", note: "blocked" }), toolCall("finish", { summary: "done" })]),
    openBrowser: async ({ proxy: given, executablePath, downloadsPath }) => {
      proxies.push(given);
      launchers.push(executablePath);
      timeline.push("open");
      if (downloadsPath) downloads.push({ path: downloadsPath, mode: (statSync(downloadsPath).mode & 0o7777).toString(8) });
      await tryPrivate(given!.server);
      return { tools: {}, fillField: async () => "typed", screenshot: async () => null, pageUrl: () => null, close: async () => void timeline.push("close") };
    },
    cleanBrowserUser: async (launcher) => void timeline.push(`clean ${launcher}`),
    startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => {} }),
  });
  try {
    expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
    expect(proxies).toEqual([{ server: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) }]);
    expect(launchers).toEqual(["/usr/local/bin/trawler-chromium"]);
    expect(timeline).toEqual(["clean /usr/local/bin/trawler-chromium", "open", "close", "clean /usr/local/bin/trawler-chromium"]);
    expect(downloads).toEqual([{ path: expect.stringMatching(new RegExp(`^${sharedDownloads}/job-`)), mode: "2770" }]);
    expect(existsSync(downloads[0]!.path)).toBe(false);
    expect((proxies[0] as { server: string }).server).not.toBe(`http://127.0.0.1:${proxy.port}`);
    expect(events.filter((e) => e.type === "blocked_request").map((e) => e.url)).toEqual(["https://169.254.169.254"]);
    const health = await fetch(`http://127.0.0.1:${proxy.port}/health`, { headers: { authorization: `Bearer ${egressToken}` } });
    expect(await health.json()).toEqual({ sessions: 0 });
  } finally {
    await proxy.close();
  }
});

test("in work mode, a browser whose close never settles still has its egress session closed when the job ends", async () => {
  const egressToken = "egress-token-".padEnd(40, "x");
  const proxy = await startEgressProxy({ token: egressToken });
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const controlPlane = (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") return Response.json(job);
    if (path.endsWith("/events")) return Response.json({ cancel: false });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const { d } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_EGRESS_PROXY: `http://127.0.0.1:${proxy.port}`, TRAWLER_EGRESS_TOKEN: egressToken, TRAWLER_BROWSER_LAUNCHER: "/usr/local/bin/trawler-chromium" },
    fetchImpl: controlPlane,
    model: () => scriptedModel([toolCall("finish", { summary: "done" })]),
    openBrowser: async () => ({ tools: {}, fillField: async () => "typed", screenshot: async () => null, pageUrl: () => null, close: () => new Promise<void>(() => {}) }),
    cleanBrowserUser: async () => {},
    startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => {} }),
  });
  try {
    expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
    const health = await fetch(`http://127.0.0.1:${proxy.port}/health`, { headers: { authorization: `Bearer ${egressToken}` } });
    expect(await health.json()).toEqual({ sessions: 0 });
  } finally {
    await proxy.close();
  }
}, 20_000);

test("in work mode, a host where the browser's user can create kernel keys is reported once, not every job", async () => {
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  const controlPlane = (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") return Response.json(job);
    if (path.endsWith("/events")) return Response.json({ cancel: false });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const reports: string[] = [];
  const { d } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_BROWSER_LAUNCHER: "/usr/local/bin/trawler-chromium" },
    fetchImpl: controlPlane,
    model: () => scriptedModel([toolCall("finish", { summary: "done" })]),
    cleanBrowserUser: async () => ({ keysReachable: true }),
    startReporting: async () => ({ report: (message: string) => void reports.push(message), maskWith: () => {}, close: async () => {} }),
  });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(0);
  expect(reports.filter((r) => r.includes("can create kernel keys"))).toHaveLength(1);
});

test("work refuses an egress proxy without its control token", async () => {
  const { d, err } = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_EGRESS_PROXY: "http://127.0.0.1:9" } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(2);
  expect(err.join("\n")).toMatch(/TRAWLER_EGRESS_TOKEN/);
});

test.each([[[]], [["--once"]]])("a work runner whose egress proxy has gone hands its job back, stops taking jobs and exits with an error instead of browsing without it (%j)", async (extra: string[]) => {
  const egressToken = "egress-token-".padEnd(40, "x");
  const proxy = await startEgressProxy({ token: egressToken });
  const job = {
    kind: "role_session", personaKey: "ana", jobId: "11111111-1111-4111-8111-111111111111", runId: "22222222-2222-4222-8222-222222222222", token: "job-token-" + "x".repeat(40),
    config: { name: "Acme", targetUrl: "https://a.test/", description: "", allowedOrigins: ["https://a.test"], personas: [{ id: "ana", name: "Ana", brief: "b" }], goals: [{ id: "g", instruction: "x" }], accounts: [], extraHeaders: {}, secretHeaders: {} },
    maxSteps: 10, budgetUsd: 1, agentModel: "m/agent", judgeModel: "m/judge",
  };
  let claims = 0;
  const handedBack: string[] = [];
  const controlPlane = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/runner/claim") {
      claims++;
      if (claims === 1) await proxy.close();
      return claims <= 3 ? Response.json(job) : new Response(null, { status: 204 });
    }
    if (path.endsWith("/release")) handedBack.push(path);
    if (path.endsWith("/complete")) throw new Error(`completed instead of handed back: ${String(init?.body)}`);
    return Response.json({ cancel: false });
  }) as typeof fetch;
  let browsers = 0;
  const { d, err } = deps({
    env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_EGRESS_PROXY: `http://127.0.0.1:${proxy.port}`, TRAWLER_EGRESS_TOKEN: egressToken },
    fetchImpl: controlPlane,
    openBrowser: async () => {
      browsers++;
      return { tools: {}, fillField: async () => "typed", screenshot: async () => null, pageUrl: () => null, close: async () => {} };
    },
    startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => {} }),
  });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", ...extra], d)).toBe(1);
  expect(claims).toBe(1);
  expect(browsers).toBe(0);
  expect(handedBack).toEqual([`/api/jobs/${job.jobId}/release`]);
  expect(err.join("\n")).toContain("stopped: the egress proxy is not answering");
});

test("a runner that must browse through the egress proxy refuses to work without the launcher that starts the browser as its own user", async () => {
  const { d, err } = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_REQUIRE_EGRESS: "1", TRAWLER_EGRESS_PROXY: "http://127.0.0.1:9", TRAWLER_EGRESS_TOKEN: "e".repeat(40) } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(2);
  expect(err.join("\n")).toMatch(/start the browser as its own user, and TRAWLER_BROWSER_LAUNCHER is not set/);
});

test("a runner that must browse through the egress proxy refuses to work without one", async () => {
  const { d, err } = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_REQUIRE_EGRESS: "1" } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], d)).toBe(2);
  expect(err.join("\n")).toMatch(/must browse through the egress proxy/);
});

test.each([[401, "does not know this runner"], [426, "upgrade the runner"]])("work stops with exit 1 and one line when the control plane answers a claim with %i", async (status, message) => {
  let claims = 0;
  const fetchImpl = (async () => (claims++, new Response(JSON.stringify({ error: "this control plane speaks protocol 9; upgrade the runner" }), { status }))) as unknown as typeof fetch;
  const closed: string[] = [];
  const { d, err } = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40) }, fetchImpl, startReporting: async () => ({ report: () => {}, maskWith: () => {}, close: async () => void closed.push("closed") }) as never });
  expect(await runCli(["work", "--control-plane", "http://localhost:9"], d)).toBe(1);
  expect(claims).toBe(1);
  expect(err.filter((l) => l.includes("claim failed"))).toEqual([expect.stringContaining(message)]);
  expect(closed).toEqual(["closed"]);
});

test("work refuses a TRAWLER_RUN_ID that is not a run's id, and sends a valid one with every claim", async () => {
  const bad = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_RUN_ID: "not-an-id" } });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], bad.d)).toBe(2);
  const bodies: unknown[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => (bodies.push(JSON.parse(String(init?.body))), new Response(null, { status: 204 }))) as unknown as typeof fetch;
  const run = "22222222-2222-4222-8222-222222222222";
  const good = deps({ env: { TRAWLER_RUNNER_TOKEN: "t".repeat(40), TRAWLER_RUN_ID: run }, fetchImpl });
  expect(await runCli(["work", "--control-plane", "http://localhost:9", "--once"], good.d)).toBe(0);
  expect(bodies).toEqual([{ run }]);
});
