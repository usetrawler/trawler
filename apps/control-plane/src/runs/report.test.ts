import { expect, test } from "vitest";
import { runResultOf } from "./comment.ts";
import { pageLabel, runView, stepsWithPeople } from "./report.ts";
import type { RunSummary } from "./runs.ts";

const job = (kind: string, status: string, extra: Partial<RunSummary["jobs"][number]> = {}) =>
  ({ id: `${kind}-${status}-${Math.random()}`, kind, status, persona_key: null, finding_key: null, usage: null, stopped_by: null, error: null, requested: false, ...extra }) as RunSummary["jobs"][number];
const finding = (key: string, persona: string, extra: Partial<RunSummary["findings"][number]> = {}) =>
  ({ key, personaKey: persona, kind: "defect", goal: "g", title: key, observed: "o", reproduction: ["a", "b"], severity: "high", replay: null, verdict: null, sameAs: null, url: null, quote: null, stepPeople: null, ...extra }) as RunSummary["findings"][number];

function summary(over: Partial<RunSummary>): RunSummary {
  return {
    startedVia: null, stoppedVia: null, origin: "app", startedBy: null,
    id: "r", number: 1, status: "running", cancelReason: null, projectId: "p", planName: null, savedPlan: null, costUsd: 0.1, budgetUsd: 2, completionUsdPerMtok: null, agentModel: "m", judgeModel: "m",
    provider: "openrouter", paidBy: "workspace", tokenCap: null, tokensUsed: 0,
    createdAt: new Date(), startedAt: new Date(), finishedAt: null, jobs: [], findings: [], goals: [], botProtection: null, browserFailures: [], target: "https://a.test/",
    personas: [{ id: "ana", name: "Ana" }, { id: "lee", name: "Lee" }], goalTexts: [{ id: "g", instruction: "Get in." }], activity: [], conversation: false, pullRequest: null, prPlan: null, conversationMessages: [], marks: [], execution: "hosted", providedAccounts: [],
    ...over,
  };
}

test("while people explore, the use stage is active and each person shows where they are", () => {
  const view = runView(summary({
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "leased", { persona_key: "lee" })],
    goals: [{ personaKey: "ana", goal: "g", status: "reached", note: "" }],
  }));
  expect(view.stages.map((s) => s.state)).toEqual(["active", "waiting", "waiting", "waiting"]);
  expect(view.personas.map((p) => p.state)).toEqual(["reached", "exploring"]);
  expect(view.personas[0]!.goals).toEqual([{ id: "g", goal: "Get in.", status: "reached", note: "", blockedBy: null }]);
  expect(view.personas[1]!.goals).toEqual([{ id: "g", goal: "Get in.", status: null, note: "", blockedBy: null }]);
  expect(view.headline).toMatch(/using the product/);
});

test("a person who went on standby shows as on standby while their job is leased, and not once it completes", () => {
  const standing = job("role_session", "leased", { persona_key: "ana", on_standby: true });
  const goals = [{ personaKey: "ana", goal: "g", status: "reached" as const, note: "" }];
  const live = runView(summary({ jobs: [standing, job("role_session", "leased", { persona_key: "lee" })], goals }));
  expect(live.personas.map((p) => p.state)).toEqual(["standby", "exploring"]);
  const done = runView(summary({ jobs: [{ ...standing, status: "succeeded", on_standby: false }, job("role_session", "leased", { persona_key: "lee" })], goals }));
  expect(done.personas.map((p) => p.state)).toEqual(["reached", "exploring"]);
});

test("a finished run sorts defects by verdict and explains the ones never judged", () => {
  const view = runView(summary({
    status: "succeeded",
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "failed", { persona_key: "lee", error: "boom" }), job("replay", "succeeded"), job("replay", "succeeded"), job("judge", "succeeded")],
    findings: [
      finding("ana:f1", "ana", { verdict: "confirmed" }),
      finding("ana:f2", "ana", { replay: { completed: false, observed: "", blockedAt: null } }),
      finding("ana:f3", "ana", { kind: "friction" }),
    ],
    goals: [{ personaKey: "ana", goal: "g", status: "failed", note: "stuck" }],
  }));
  expect(view.stages.map((s) => s.state)).toEqual(["done", "done", "done", "done"]);
  expect(view.report.confirmed.map((f) => [f.key, f.personaName, f.goalText])).toEqual([["ana:f1", "Ana", "Get in."]]);
  expect(view.report.notJudged[0]!.reason).toMatch(/could not follow/);
  expect(view.report.friction).toHaveLength(1);
  expect(view.personas.map((p) => p.state)).toEqual(["missed", "failed"]);
  expect(view.headline).toBe("1 defect confirmed.");
  expect(view.goalsTotal).toBe(2);
});

test("a run stopped at the cap says so, and skipped stages are marked", () => {
  const view = runView(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "cancelled", { persona_key: "lee" })], findings: [finding("ana:f1", "ana")] }));
  expect(view.stages.map((s) => s.state)).toEqual(["done", "skipped", "skipped", "done"]);
  expect(view.personas[1]!.state).toBe("cancelled");
  expect(view.report.notJudged[0]!.reason).toMatch(/ended before/);
  expect(view.headline).toBe("Stopped at the spending limit. None of the reported defects was confirmed.");
});

test("a capped run's API result counts defects that were never replayed and is not worded as clean", () => {
  const result = runResultOf(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" })], findings: [finding("ana:f1", "ana"), finding("ana:f2", "ana")] }), "https://app.test");
  expect(result).toMatchObject({ status: "stopped_budget", finished: true, unverified: 2, defects: { confirmed: 0 } });
  expect(result.commentMarkdown).toContain("### Trawler ran out of its budget before it finished testing this change");
  expect(result.commentMarkdown).toContain("2 reported defects were not checked by a second try");
  expect(result.commentMarkdown).not.toContain("found no confirmed defects");
});

test("a run stopped while someone was still exploring settles instead of looking live forever", () => {
  const view = runView(summary({ status: "cancelled", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "leased", { persona_key: "lee" })] }));
  expect(view.live).toBe(false);
  expect(view.personas.map((p) => p.state)).toEqual(["finished", "cancelled"]);
  expect(view.stages.map((s) => s.state)).toEqual(["done", "skipped", "skipped", "done"]);
});

test("a finished run keeps refreshing while a session or judge is still out, or a judge asked for again waits, so a person who reports after the run stopped shows how they really ended; a job nobody will take stops it", () => {
  const stopped = (last: string) => runView(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", last, { persona_key: "lee" })] }));
  expect(stopped("leased").refreshes).toBe(true);
  expect(stopped("queued").refreshes).toBe(false);
  const reported = stopped("succeeded");
  expect(reported.refreshes).toBe(false);
  expect(reported.personas.map((p) => p.state)).toEqual(["finished", "finished"]);
  expect(stopped("cancelled").refreshes).toBe(false);
  expect(runView(summary({ status: "cancelled", jobs: [job("replay", "succeeded"), judged("leased")], findings: [finding("ana:f1", "ana", replayed)] })).refreshes).toBe(true);
  expect(runView(summary({ jobs: [job("role_session", "queued", { persona_key: "ana" })] })).refreshes).toBe(true);
  expect(finished({ jobs: [judged("failed", modelError), judged("queued", { requested: true })], findings: [finding("ana:f1", "ana", replayed)] }).refreshes).toBe(true);
  expect(finished({ jobs: [judged("succeeded")], findings: [finding("ana:f1", "ana", replayed)] }).refreshes).toBe(false);
});

test("a stopped run says why it stopped, and never that the person reading it stopped it", () => {
  const headline = (cancelReason: RunSummary["cancelReason"]) => runView(summary({ status: "cancelled", cancelReason })).headline;
  expect([headline("stopped"), headline("key_removed"), headline(null)]).toEqual(["Someone stopped this run.", "Stopped when the AI key was removed.", "Someone stopped this run."]);
});

test("replays that were all cancelled by the cap count as skipped, not done", () => {
  const view = runView(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("replay", "cancelled"), job("replay", "cancelled")] }));
  expect(view.stages[1]!.state).toBe("skipped");
});

test("reaching one of several goals is not reported as reaching the goal", () => {
  const view = runView(summary({
    goalTexts: [{ id: "g", instruction: "Get in." }, { id: "h", instruction: "Pay." }],
    jobs: [job("role_session", "succeeded", { persona_key: "ana" })],
    goals: [{ personaKey: "ana", goal: "g", status: "reached", note: "" }],
  }));
  expect(view.personas[0]!.state).toBe("finished");
});

test("each person is shown and counted only with their own goals, and a goal from an older run with no owner counts for everyone", () => {
  const view = runView(summary({
    status: "succeeded",
    goalTexts: [{ id: "g", instruction: "Get in." }, { id: "submit", instruction: "Submit a pitch.", personaId: "ana" }, { id: "review", instruction: "Review a pitch.", personaId: "lee" }],
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" })],
    goals: [
      { personaKey: "ana", goal: "g", status: "reached", note: "" },
      { personaKey: "ana", goal: "submit", status: "reached", note: "" },
      { personaKey: "lee", goal: "g", status: "reached", note: "" },
    ],
  }));
  expect(view.personas.map((p) => [p.id, p.state, p.goals.map((g) => g.id)])).toEqual([
    ["ana", "reached", ["g", "submit"]],
    ["lee", "finished", ["g", "review"]],
  ]);
  expect(view.goalsTotal).toBe(4);
});

const replayed = { replay: { completed: true, observed: "Internal Server Error", blockedAt: null } };
const judged = (status: string, extra: Partial<RunSummary["jobs"][number]> = {}) => job("judge", status, { finding_key: "ana:f1", ...extra });
const modelError = { stopped_by: "error", error: "the model ran out of room before it gave a verdict (2 tries)" };
const finished = (over: Partial<RunSummary>) => runView(summary({ status: "succeeded", ...over }));

test("a defect whose judge failed is shown as could not be judged with the model's error, not as inconclusive", () => {
  const view = finished({
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("replay", "succeeded"), judged("failed", { stopped_by: "error", error: "No output generated." })],
    findings: [finding("ana:f1", "ana", { ...replayed, verdict: "inconclusive" })],
  });
  expect(view.report.inconclusive).toEqual([]);
  expect(view.report.notJudged).toEqual([]);
  expect(view.report.couldNotJudge).toEqual([expect.objectContaining({ key: "ana:f1", reason: "Model error: No output generated.", action: "judge_again" })]);
  expect(view.rejudging).toBe(false);
});

test("a failed judge job never hides a confirmed or refuted verdict the judge did give", () => {
  for (const verdict of ["confirmed", "refuted"] as const) {
    const view = finished({ jobs: [judged("failed", { stopped_by: null, error: "the runner stopped answering" })], findings: [finding("ana:f1", "ana", { ...replayed, verdict })] });
    expect(view.report[verdict].map((f) => f.key)).toEqual(["ana:f1"]);
    expect(view.report.couldNotJudge).toEqual([]);
  }
});

test("only the model's own failures are called model errors", () => {
  for (const [extra, reason] of [
    [{ stopped_by: "error", error: "the model gave no verdict (2 tries)" }, "Model error: the model gave no verdict (2 tries)"],
    [{ stopped_by: "error", error: "No output generated." }, "Model error: No output generated."],
    [{ stopped_by: null, error: "the runner stopped answering" }, "Failed: the runner stopped answering"],
    [{ stopped_by: "error", error: "the runner could not report events: HTTP 503 from /api/jobs/x/events" }, "Failed: the runner could not report events: HTTP 503 from /api/jobs/x/events"],
    [{ stopped_by: "error", error: "the job has no finding" }, "Failed: the job has no finding"],
    [{ stopped_by: "error", error: "invalid or expired job token" }, "Failed: invalid or expired job token"],
  ] as const) {
    const view = finished({ jobs: [judged("failed", extra)], findings: [finding("ana:f1", "ana", replayed)] });
    expect(view.report.couldNotJudge.map((f) => f.reason)).toEqual([reason]);
  }
});

test("a judge the provider refused the key for says so, and can be judged again", () => {
  const view = finished({ jobs: [judged("failed", { stopped_by: "error", error: "the provider refused the workspace key; an owner or admin can replace it in Settings" })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(view.report.couldNotJudge).toEqual([expect.objectContaining({ reason: "Failed: the provider refused the workspace key; an owner or admin can replace it in Settings", action: "judge_again" })]);
});

test("a judge stopped by the proxy or the cap says why, and offers judging again only while the cap has room", () => {
  const recordedBeforeKeyRefusalsFailed = finished({ jobs: [judged("succeeded", { stopped_by: "budget", error: "the provider account behind the workspace key is out of credits" })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(recordedBeforeKeyRefusalsFailed.report.couldNotJudge).toEqual([expect.objectContaining({ reason: "Stopped: the provider account behind the workspace key is out of credits", action: "judge_again" })]);
  const capped = finished({ status: "stopped_budget", costUsd: 2.01, jobs: [judged("succeeded", { stopped_by: "budget" })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(capped.report.couldNotJudge).toEqual([expect.objectContaining({ reason: "The spending limit ran out before the two tries were compared.", action: "cap_spent" })]);
  const stopped = (cancelReason: RunSummary["cancelReason"]) =>
    finished({ status: "cancelled", cancelReason, jobs: [judged("succeeded", { stopped_by: "budget", error: "the run is no longer active" })], findings: [finding("ana:f1", "ana", replayed)] }).report.couldNotJudge.map((f) => f.reason);
  expect([stopped("stopped"), stopped("key_removed"), stopped(null)]).toEqual([
    ["The run was stopped before the two tries were compared."],
    ["The AI key was removed before the two tries were compared."],
    ["The run was stopped before the two tries were compared."],
  ]);
  const spent = finished({ status: "stopped_budget", costUsd: 2, jobs: [judged("succeeded", { stopped_by: "budget", error: "the run has spent its budget" })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(spent.report.couldNotJudge.map((f) => f.reason)).toEqual(["The spending limit ran out before the two tries were compared."]);
});

test("a judge stopped without a recorded reason does not claim the cap ran out while it has room", () => {
  const legacy = finished({ costUsd: 0.3, jobs: [judged("succeeded", { stopped_by: "budget" })], findings: [finding("ana:f1", "ana", { ...replayed, verdict: "inconclusive" })] });
  expect(legacy.report.couldNotJudge.map((f) => [f.reason, f.action])).toEqual([["The model call was refused before the two tries were compared.", "judge_again"]]);
  const again = finished({ status: "cancelled", jobs: [judged("failed", modelError), judged("succeeded", { stopped_by: "budget", requested: true })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(again.report.couldNotJudge.map((f) => f.reason)).toEqual(["The model call was refused before the two tries were compared."]);
});

test("judging again is not offered once the run's cap is spent", () => {
  const dollars = finished({ status: "stopped_budget", costUsd: 2, jobs: [judged("failed", modelError)], findings: [finding("ana:f1", "ana", replayed)] });
  const tokens = finished({ tokenCap: 1000, tokensUsed: 1000, jobs: [judged("failed", modelError)], findings: [finding("ana:f1", "ana", replayed)] });
  const room = finished({ costUsd: 1.99, tokenCap: 1000, tokensUsed: 999, jobs: [judged("failed", modelError)], findings: [finding("ana:f1", "ana", replayed)] });
  expect([dollars, tokens, room].map((v) => v.report.couldNotJudge[0]!.action)).toEqual(["cap_spent", "cap_spent", "judge_again"]);
});

test("an old inconclusive that the judge wrote when the proxy refused it is not taken as a verdict", () => {
  const legacy = finished({ jobs: [judged("succeeded", { stopped_by: "budget" })], findings: [finding("ana:f1", "ana", { ...replayed, verdict: "inconclusive" })] });
  expect(legacy.report.inconclusive).toEqual([]);
  expect(legacy.report.couldNotJudge.map((f) => f.key)).toEqual(["ana:f1"]);
  const genuine = finished({ jobs: [judged("failed", modelError), judged("succeeded", { stopped_by: "budget", requested: true })], findings: [finding("ana:f1", "ana", { ...replayed, verdict: "inconclusive" })] });
  expect(genuine.report.inconclusive.map((f) => f.key)).toEqual(["ana:f1"]);
});

test("while the run is live a failed judge waits for the run to end before it can be judged again", () => {
  const view = runView(summary({ jobs: [judged("failed", modelError), job("replay", "queued")], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(view.report.couldNotJudge.map((f) => f.action)).toEqual(["after_run"]);
});

test("a defect being judged again says so while it waits and while it runs, and the finished run keeps updating", () => {
  for (const status of ["queued", "leased"]) {
    const view = finished({ jobs: [judged("failed", modelError), judged(status, { requested: true })], findings: [finding("ana:f1", "ana", replayed)] });
    expect(view.live).toBe(false);
    expect(view.rejudging).toBe(true);
    expect(view.report.couldNotJudge).toEqual([expect.objectContaining({ key: "ana:f1", reason: "Comparing again…", action: "judging" })]);
    expect(view.stages.find((st) => st.label === "Judge")!.state).toBe("active");
  }
});

test("a judge that was still running when the run stopped is not shown as judging again", () => {
  const view = runView(summary({ status: "cancelled", jobs: [job("replay", "succeeded"), judged("leased")], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(view.rejudging).toBe(false);
  expect(view.report.couldNotJudge).toEqual([]);
  expect(view.report.notJudged.map((f) => f.reason)).toEqual(["The run ended before the two tries were compared."]);
});

test("a finished run left with less than one output token of its cap counts as spent, so its unjudged defects are not offered Judge again", () => {
  const unjudged = (over: Partial<RunSummary>) => finished({ jobs: [judged("failed", modelError)], findings: [finding("ana:f1", "ana", replayed)], budgetUsd: 2, ...over }).report.couldNotJudge.map((f) => f.action);
  expect(unjudged({ costUsd: 2 - 0.000001, completionUsdPerMtok: 1.2 })).toEqual(["cap_spent"]);
  expect(unjudged({ costUsd: 2 - 0.0000013, completionUsdPerMtok: 1.2 })).toEqual(["judge_again"]);
  expect(unjudged({ costUsd: 2 - 0.000001, completionUsdPerMtok: null })).toEqual(["judge_again"]);
  expect(unjudged({ costUsd: 2, completionUsdPerMtok: null })).toEqual(["cap_spent"]);
});

test("a defect whose judge again failed too can be judged again", () => {
  const view = finished({ jobs: [judged("failed", modelError), judged("failed", { ...modelError, requested: true })], findings: [finding("ana:f1", "ana", replayed)] });
  expect(view.rejudging).toBe(false);
  expect(view.report.couldNotJudge).toEqual([expect.objectContaining({ key: "ana:f1", reason: "Model error: the model ran out of room before it gave a verdict (2 tries)", action: "judge_again" })]);
});

test("a defect judged again takes its new verdict", () => {
  const view = finished({
    jobs: [judged("failed", modelError), judged("succeeded", { stopped_by: "done", requested: true })],
    findings: [finding("ana:f1", "ana", { ...replayed, verdict: "confirmed" })],
  });
  expect(view.report.confirmed.map((f) => [f.key, f.severity])).toEqual([["ana:f1", "high"]]);
  expect(view.report.couldNotJudge).toEqual([]);
  expect(view.rejudging).toBe(false);
  expect(view.headline).toBe("1 defect confirmed.");
});

test("a defect that was replayed but never judged is not said to be unreplayed", () => {
  const ended = runView(summary({ status: "stopped_budget", jobs: [job("replay", "succeeded"), judged("cancelled")], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(ended.report.notJudged.map((f) => f.reason)).toEqual(["The run ended before the two tries were compared."]);
  const live = runView(summary({ jobs: [job("replay", "succeeded"), judged("queued")], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(live.report.notJudged.map((f) => f.reason)).toEqual(["Waiting for the two tries to be compared."]);
});

test("in a team session a person between turns waits for their next one, and is counted over all their turns", () => {
  const team = summary({
    goalTexts: [{ id: "submit", instruction: "Submit.", personaId: "ana" }, { id: "review", instruction: "Review.", personaId: "lee" }, { id: "decision", instruction: "See the decision.", personaId: "ana" }],
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "leased", { persona_key: "lee" }), job("role_session", "queued", { persona_key: "ana" })],
    goals: [{ personaKey: "ana", goal: "submit", status: "reached", note: "" }],
  });
  const view = runView(team);
  expect(view.personas.map((p) => [p.id, p.state, p.hadTurn])).toEqual([["ana", "waiting", true], ["lee", "exploring", false]]);
  expect(view.stages[0]!.detail).toBe("2 people taking 3 turns");
  const done = runView({ ...team, status: "succeeded", jobs: team.jobs.map((j) => ({ ...j, status: "succeeded" })), goals: [...team.goals, { personaKey: "ana", goal: "decision", status: "reached", note: "" }, { personaKey: "lee", goal: "review", status: "reached", note: "" }] });
  expect(done.personas.map((p) => p.state)).toEqual(["reached", "reached"]);
  expect(done.goalsTotal).toBe(3);
});

test("the headline says the accounts are being checked, and why a refused account stopped the run", () => {
  expect(runView(summary({ jobs: [job("account_check", "leased"), job("role_session", "queued", { persona_key: "ana" })] })).headline).toBe("Checking that the test accounts can sign in.");
  const refused = runView(summary({
    status: "cancelled", cancelReason: "account_refused",
    jobs: [
      job("account_check", "failed", { error: "The product refused the username and password of ana@acme.test: Username and password do not match" }),
      job("account_check", "failed", { error: "the browser failed 3 times in a row" }),
      job("role_session", "cancelled", { persona_key: "ana" }),
    ],
  }));
  expect(refused.headline).toBe("The product refused the username and password of ana@acme.test: Username and password do not match. Check that account on the plan and run again.");
});

test("a defect whose replay job failed says so under Not judged, with the job's error, whatever the replay stored", () => {
  const view = runView(summary({
    status: "succeeded",
    jobs: [
      job("role_session", "succeeded", { persona_key: "ana" }),
      job("replay", "failed", { finding_key: "ana:f1", error: "the browser failed 3 times in a row" }),
      job("replay", "failed", { finding_key: "ana:f2", stopped_by: "error", error: "the model's replies kept being cut off" }),
      job("replay", "succeeded", { finding_key: "ana:f3" }),
    ],
    findings: [
      finding("ana:f1", "ana", { replay: { completed: false, observed: "", blockedAt: null } }),
      finding("ana:f2", "ana"),
      finding("ana:f3", "ana", { replay: { completed: false, observed: "", blockedAt: null } }),
    ],
  }));
  expect(view.report.notJudged.map((f) => [f.key, f.reason])).toEqual([
    ["ana:f1", "The second try failed: the browser failed 3 times in a row"],
    ["ana:f2", "The second try hit a model error: the model's replies kept being cut off"],
    ["ana:f3", "The second try could not follow the steps far enough to tell."],
  ]);
  expect(view.headline).toBe("None of the reported defects was confirmed.");
});

test("a run whose every defect went unchecked because its replay failed does not read as if they were checked", () => {
  const failed = (key: string) => job("replay", "failed", { finding_key: key, error: "the provider refused the key" });
  const all = runView(summary({ status: "succeeded", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), failed("ana:f1"), failed("ana:f2")], findings: [finding("ana:f1", "ana"), finding("ana:f2", "ana")] }));
  expect(all.headline).toBe("None of the reported defects could be checked: every second try failed.");
  const capped = runView(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), failed("ana:f1")], findings: [finding("ana:f1", "ana")] }));
  expect(capped.headline).toBe("Stopped at the spending limit. None of the reported defects could be checked: every second try failed.");
});

test("a replay marked failed that still reported and went to the judge reads as judged, not as unchecked", () => {
  const replayed = { replay: { completed: true, observed: "Submit did nothing.", blockedAt: null } };
  const reported = job("replay", "failed", { finding_key: "ana:f1", stopped_by: "error", error: "the runner could not report events: timeout" });
  const capped = runView(summary({ status: "stopped_budget", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), reported, job("judge", "cancelled", { finding_key: "ana:f1" })], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(capped.headline).toBe("Stopped at the spending limit. None of the reported defects was confirmed.");
  expect(capped.report.notJudged.map((f) => f.reason)).toEqual(["The run ended before the two tries were compared."]);
  const waiting = runView(summary({ jobs: [job("role_session", "succeeded", { persona_key: "ana" }), reported, job("judge", "queued", { finding_key: "ana:f1" })], findings: [finding("ana:f1", "ana", replayed)] }));
  expect(waiting.report.notJudged.map((f) => f.reason)).toEqual(["Waiting for the two tries to be compared."]);
});

test("defects that were the same as another count once, under the first report, which carries who else found it and how, and the worst severity any of them gave", () => {
  const shots = { reported: "shot-lee", replayed: null };
  const view = runView(summary({
    status: "succeeded",
    jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" }), job("group", "succeeded"), job("replay", "succeeded"), job("judge", "succeeded")],
    findings: [
      finding("ana:f1", "ana", { verdict: "confirmed", severity: "low" }),
      finding("lee:f1", "lee", { sameAs: "ana:f1", severity: "medium", title: "Save does nothing", reproduction: ["Open /x", "Press Save"], screenshots: shots }),
      finding("lee:f2", "lee", { sameAs: "ana:f1", title: "Save ignored" }),
    ],
  }));
  expect(view.report.confirmed.map((f) => f.key)).toEqual(["ana:f1"]);
  expect(view.report.confirmed[0]!.sameReports).toEqual([
    { key: "lee:f1", title: "Save does nothing", observed: "o", screenshots: shots, personaName: "Lee", goalText: "Get in.", reproduction: ["Open /x", "Press Save"], page: null, quote: null },
    expect.objectContaining({ key: "lee:f2", personaName: "Lee" }),
  ]);
  expect(view.report.notJudged).toEqual([]);
  expect(view.headline).toBe("1 defect confirmed.");
  expect(view.personas.map((p) => p.defects)).toEqual([1, 2]);
});

test("while the defects are being grouped the replay stage is already under way, and each defect says so", () => {
  const view = runView(summary({ jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" }), job("group", "leased")], findings: [finding("ana:f1", "ana"), finding("lee:f1", "lee")] }));
  expect(view.stages.map((s) => s.state)).toEqual(["done", "active", "waiting", "waiting"]);
  expect(view.report.notJudged.map((f) => f.reason)).toEqual(["Checking whether others found the same defect.", "Checking whether others found the same defect."]);
});

test("while a run's only defect is checked against the findings marked not a bug, it says so, and friction to replay as a defect waits for its replay", () => {
  const view = runView(summary({ jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("group", "leased")], findings: [finding("ana:f1", "ana"), finding("ana:f2", "ana", { kind: "defect", filedAs: "friction" })] }));
  expect(view.report.notJudged.map((f) => f.reason)).toEqual(["Checking it against the reports marked not a bug.", "Waiting for its second try."]);
});

test("a run stopped while or right after the defects were grouped, before any replay, shows the replay stage as skipped", () => {
  const view = runView(summary({ status: "cancelled", jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" }), job("group", "succeeded")], findings: [finding("ana:f1", "ana"), finding("lee:f1", "lee")] }));
  expect(view.stages.map((s) => s.state)).toEqual(["done", "skipped", "skipped", "done"]);
  expect(view.report.notJudged.map((f) => f.reason)).toEqual(["The run ended before its second try.", "The run ended before its second try."]);
});

test("a finding's page reads as its path and query on the product, and names the host only on another origin", () => {
  expect(pageLabel("https://app.acme.test/invoices/new?step=2", "https://app.acme.test/")).toBe("/invoices/new?step=2");
  expect(pageLabel("https://login.acme.test/sso", "https://app.acme.test/")).toBe("login.acme.test/sso");
  expect(pageLabel(null, "https://app.acme.test/")).toBeNull();
  expect(pageLabel("not a url", "https://app.acme.test/")).toBeNull();
  expect(pageLabel("https://app.acme.test/reset?token=%E2%80%A2%E2%80%A2%E2%80%A2&next=%2Fhome", "https://app.acme.test/")).toBe("/reset?token=•••&next=/home");
  expect(pageLabel("https://app.acme.test/a%ZZb", "https://app.acme.test/")).toBe("/a%ZZb");
  expect(pageLabel("https://app.acme.test/login?next=%2Finvite%2Faccept%3Ftoken%3D%E2%80%A2%E2%80%A2%E2%80%A2", "https://app.acme.test/")).toBe("/login?next=/invite/accept?token=•••");
  expect(pageLabel("https://app.acme.test/faktury/zaleg%C5%82e", "https://app.acme.test/")).toBe("/faktury/zaległe");
});

test("a report's steps name who did each one when the finding records it, and stay as they were otherwise", () => {
  const name = new Map([["priya", "Priya"], ["marco", "Marco"]]);
  expect(stepsWithPeople(["Submit Solar", "Click Accept"], ["priya", "marco"], name)).toEqual(["Priya: Submit Solar", "Marco: Click Accept"]);
  expect(stepsWithPeople(["Submit Solar", "Click Accept"], null, name)).toEqual(["Submit Solar", "Click Accept"]);
  expect(stepsWithPeople(["a", "b"], ["gone", "marco"], name)).toEqual(["gone: a", "Marco: b"]);
  const view = runView(summary({ status: "succeeded", findings: [finding("ana:f1", "ana", { verdict: "confirmed", reproduction: ["Invite Lee", "Open the invite"], stepPeople: ["ana", "lee"] })] }));
  expect(view.report.confirmed[0]!.reproduction).toEqual(["Ana: Invite Lee", "Lee: Open the invite"]);
});

test("friction being judged again keeps the judge stage active, and friction marked not a bug is only under Not a bug", () => {
  const candidate = finding("ana:fr", "ana", { kind: "friction", filedAs: "friction", replay: { completed: true, observed: "x", blockedAt: null } } as never);
  const judging = runView(summary({ status: "succeeded", finishedAt: new Date(), jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("judge", "queued", { finding_key: "ana:fr", requested: true })], findings: [candidate] }));
  expect(judging.rejudging).toBe(true);
  expect(judging.stages.find((s) => s.label === "Judge")!.state).toBe("active");
  expect(judging.report.couldNotJudge.map((f) => [f.key, f.action])).toEqual([["ana:fr", "judging"]]);

  const marked = runView(summary({ status: "succeeded", finishedAt: new Date(), jobs: [job("judge", "failed", { finding_key: "ana:fr", error: "No output generated." })], findings: [{ ...candidate, dismissal: { reason: "Intended.", userId: "u1", at: new Date(), by: null } } as never] }));
  expect(marked.report.couldNotJudge).toEqual([]);
  expect(marked.report.friction).toEqual([]);
  expect(marked.report.dismissed.map((f) => f.key)).toEqual(["ana:fr"]);
});

test("a finished run with no defects says how few goals it reached when most were missed", () => {
  const finished = (goals: RunSummary["goals"]) => runView(summary({ status: "succeeded", personas: [{ id: "ana", name: "Ana" }], goalTexts: [{ id: "g", instruction: "Get in.", personaId: "ana" }, { id: "h", instruction: "Add a task.", personaId: "ana" }, { id: "i", instruction: "See it.", personaId: "ana" }], goals }));
  const reached = (id: string) => ({ personaKey: "ana", goal: id, status: "reached" as const, note: "" });
  const view = finished([reached("g")]);
  expect(view.headline).toBe("No defects found, but only 1 of 3 goals were checked (not checked: 2 not finished), so this run cannot say the change works.");
  expect(view.unreachedGoals).toEqual(["Add a task.", "See it."]);
  expect(finished([reached("g"), reached("h")]).headline).toBe("No defects in the 2 goals checked.");
  const blocked = (id: string, blockedBy: "product" | "setup" | "person") => ({ personaKey: "ana", goal: id, status: "failed" as const, note: "", blockedBy });
  expect(finished([reached("g"), blocked("h", "setup"), blocked("i", "person")]).headline).toBe("No defects found, but only 1 of 3 goals were checked (not checked: 1 because the setup lacked what it needed, 1 because a person could not find the way), so this run cannot say the change works.");
  expect(finished([reached("g"), blocked("h", "product"), blocked("i", "setup")]).headline).toBe("No defects in the 2 goals checked.");
});

test("a run an assistant stopped names the assistant and the person, and falls back to the plain reason without them", () => {
  const via = { kind: "mcp" as const, client: "Claude Code", clientHost: null, person: "Lee Park" };
  expect(runView(summary({ status: "cancelled", cancelReason: "stopped_over_mcp", stoppedVia: via })).headline).toBe("Stopped by Claude Code for Lee Park over MCP.");
  expect(runView(summary({ status: "cancelled", cancelReason: "stopped_over_mcp" })).headline).toBe("Stopped by an assistant over MCP.");
});

test("a failed run names its cause when every turn failed for the same short reason, and stays general otherwise", () => {
  const failed = (...errors: Array<string | null>) => runView(summary({ status: "failed", jobs: errors.map((error, i) => job("role_session", "failed", { id: `f${i}`, persona_key: `p${i}`, error })) })).headline;
  expect(failed("the product's address did not answer: 502 Bad Gateway.", "the product's address did not answer: 502 Bad Gateway")).toBe("This run could not finish: the product's address did not answer: 502 Bad Gateway.");
  expect(failed("the browser crashed", "the model stopped")).toBe("This run could not finish.");
  expect(failed("x".repeat(200))).toBe("This run could not finish.");
  expect(failed(null)).toBe("This run could not finish.");
});
