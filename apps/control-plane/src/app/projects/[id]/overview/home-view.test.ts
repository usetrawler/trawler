import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { RunLine } from "../../../../projects/overview.ts";
import type { GoingRun, OpenFinding, PullRequestLine } from "../../../../projects/project-home.ts";
import { ProjectHomeView } from "./home-view.tsx";

const run = (number: number, patch: Partial<RunLine> = {}): RunLine => ({
  id: `r${number}`, number, status: "succeeded", createdAt: new Date("2026-11-07T09:00:00Z"), costUsd: 0.2, tokenCap: null, tokensUsed: 0, confirmed: 0, unchecked: false, goalsReached: 3, goalsTotal: 4,
  projectId: "p1", projectName: "Recurro", projectSite: null, planName: null, startedVia: null, origin: "app", ...patch,
});
const going = (r: RunLine, ...inside: string[]): GoingRun => ({ ...r, inside });
const finding = (key: string, patch: Partial<OpenFinding> = {}): OpenFinding => ({ projectId: "p1", key, title: `Title ${key}`, severity: "high", person: "Maya", personIndex: 0, screenshot: null, source: "PR #21", runNumber: 292, reportedAt: new Date("2026-11-07T10:00:00Z"), ...patch });
const pr = (number: number, r: RunLine, patch: Partial<PullRequestLine> = {}): PullRequestLine => ({ number, title: `feat: change ${number}`, url: null, plan: { id: "pp", label: "v16", ofPullRequest: true }, run: r, ...patch });
const render = (props: Partial<Parameters<typeof ProjectHomeView>[0]> = {}) => renderToStaticMarkup(createElement(ProjectHomeView, { projectId: "p1", runs: 12, finished: 10, findings: [], going: [], pullRequests: [], pullRequestCount: 0, ...props }));

test("the home leads with how many confirmed defects are open, then lists each, linked to the finding in its run", () => {
  const html = render({ findings: [finding("maya:f1", { screenshot: "11111111-1111-4111-8111-111111111111" }), finding("devon:f2", { severity: "low", person: null, source: "Plan 1", runNumber: 293 })] });
  expect(html).toContain(">2 confirmed defects are open, from PR #21 and Plan 1.</p>");
  expect(html).toMatch(/<h2 id="open-findings"[^>]*>Open defects<\/h2>/);
  expect(html).toContain('href="/runs/0292#finding-maya%3Af1"');
  expect(html).toContain('<img src="/api/artifacts/11111111-1111-4111-8111-111111111111" alt=""');
  const said = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(said).toMatch(/high severity Maya Title maya:f1 Confirmed PR #21, /);
  expect(said).toMatch(/Title devon:f2 low severity Plan 1, .* Confirmed/);
});

test("with nothing open the home says so, and a project without runs points at its plan", () => {
  expect(render()).toContain(">No confirmed defects are open.</p>");
  expect(render()).not.toContain("open-findings");
  const empty = render({ runs: 0 });
  expect(empty).toContain(">No runs yet.</p>");
  expect(empty).toMatch(/Check the <a href="\/projects\/p1"[^>]*>plan<\/a>, then start a run/);
  expect(empty).not.toContain("View run history");
});

test("a run that is going shows on one line with a way to watch it", () => {
  const html = render({ going: [going(run(300, { status: "running", savedPlan: { name: "PR #24 v16", title: null } }), "Maya"), going(run(301, { status: "queued" })), going(run(302, { status: "running" }))] });
  expect(html).toMatch(/>Maya is using Recurro<\/span> <span[^>]*>Run 0300, PR #24 v16, 3 of 4 goals worked so far<\/span><\/span><a href="\/runs\/0300"[^>]*>Watch<span class="sr-only"> Run 0300<\/span><\/a>/);
  expect(html).toMatch(/>Recurro is waiting for a runner<\/span> <span[^>]*>Run 0301<\/span><\/span><a href="\/runs\/0301"[^>]*>Watch<span class="sr-only"> Run 0301<\/span><\/a>/);
  expect(html).toContain(">Trawler is working on Recurro</span>");
  expect(render()).not.toContain("Watch");
});

test("with nothing going, the latest run shows how it ended, so a failed or cancelled run is not lost", () => {
  const html = render({ latest: run(299, { status: "failed", savedPlan: { name: "Plan 1", title: null } }) });
  expect(html).toMatch(/Latest run: <a href="\/runs\/0299"[^>]*>Run 0299<\/a>, Plan 1, <span class="text-bad">Failed<\/span>, /);
  expect(render({ latest: run(299), going: [going(run(300, { status: "running" }))] })).not.toContain("Latest run");
});

test("the latest three pull requests follow, each with its plan, its run and the result, and All leads to the rest", () => {
  const html = render({ pullRequests: [pr(24, run(300, { status: "running" })), pr(23, run(294, { status: "stopped_budget" })), pr(22, run(293, { confirmed: 1 }), { plan: { id: "pl1", label: "Plan 1", ofPullRequest: false } }), pr(21, run(292))], pullRequestCount: 12 });
  expect(html.match(/<li><a href="\/runs\/\d+" class="group grid/g)).toHaveLength(3);
  expect(html).toMatch(/#24<\/span><span[^>]*><span[^>]*>feat: change 24<\/span><span[^>]*>Plan v16, Run 0300<\/span><\/span><span[^>]*text-muted[^>]*>Live<\/span>/);
  expect(html).toMatch(/>Plan 1, Run 0293<\/span><\/span><span class="[^"]*font-semibold text-ink[^"]*">1 confirmed<\/span>/);
  expect(html).toContain(">Stopped at its spending limit, no defect confirmed<");
  expect(html).toMatch(/<a href="\/projects\/p1\/pull-requests"[^>]*>All 12<span class="sr-only"> pull requests<\/span><\/a>/);
  expect(render({ pullRequests: [pr(24, run(300))], pullRequestCount: 1 })).not.toContain("All 1");
});

test("an empty home says what to do next: check the plan, see why the last run stopped, or start after the next change", () => {
  const said = (props: Partial<Parameters<typeof ProjectHomeView>[0]>) => render(props).replace(/<[^>]+>/g, "");
  expect(said({ runs: 3, finished: 0 })).toContain("Open the latest run to see why it stopped, then start another from the plan.");
  expect(said({ runs: 3, finished: 2 })).toContain("Nothing confirmed is waiting for you.");
  expect(said({ runs: 0, finished: 0 })).toContain("Check the plan, then start a run");
});
