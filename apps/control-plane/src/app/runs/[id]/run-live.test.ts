import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { runView } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";

vi.mock("./actions.ts", () => ({ cancelRunAction: async () => true, judgeAgainAction: async () => ({}), runAgainAction: async () => ({}), dismissFindingAction: async () => ({}), undoDismissalAction: async () => ({}) }));

const { RunLive } = await import("./run-live.tsx");
const { scenesOf } = await import("./live-stage.tsx");
const { verdictOf } = await import("./verdict.ts");
const { personLine } = await import("./people-column.tsx");

const job = (kind: string, status: string, extra: Partial<RunSummary["jobs"][number]> = {}) =>
  ({ id: `${kind}-${status}-${Math.random()}`, kind, status, persona_key: null, finding_key: null, usage: null, stopped_by: null, error: null, requested: false, ...extra }) as RunSummary["jobs"][number];
const finding = (key: string, persona: string, extra: Partial<RunSummary["findings"][number]> = {}) =>
  ({ key, personaKey: persona, kind: "defect", filedAs: null, goal: "g1", title: key, observed: "o", reproduction: ["Open Invoices.", "Save."], severity: "high", replay: null, verdict: null, sameAs: null, url: null, quote: null, stepPeople: null, screenshots: { reported: null, replayed: null }, dismissal: null, ...extra }) as RunSummary["findings"][number];
const summary = (over: Partial<RunSummary>): RunSummary => ({
  startedVia: null, stoppedVia: null, origin: "app", startedBy: null,
  id: "run-1", number: 7, status: "succeeded", cancelReason: null, projectId: "project-1", planName: null, savedPlan: null, costUsd: 0.35, budgetUsd: 2, completionUsdPerMtok: null, agentModel: "deepseek/deepseek-v4.1-flash", judgeModel: "deepseek/deepseek-v4.1-flash",
  provider: "openrouter", paidBy: "workspace", tokenCap: null, tokensUsed: 0, createdAt: new Date("2026-09-25T19:40:00Z"), startedAt: new Date("2026-09-25T19:40:05Z"), finishedAt: new Date("2026-09-25T19:59:00Z"),
  jobs: [], findings: [], goals: [], botProtection: null, browserFailures: [], target: "https://app.acme.test/", activity: [], conversation: false, pullRequest: null, prPlan: null, conversationMessages: [], marks: [], execution: "hosted", providedAccounts: [],
  personas: [{ id: "ana", name: "Ana" }, { id: "lee", name: "Lee Park" }], goalTexts: [{ id: "g1", instruction: "Get an account." }, { id: "g2", instruction: "Send an invoice." }],
  ...over,
});
const finished = summary({
  jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" })],
  goals: [
    { personaKey: "ana", goal: "g1", status: "reached", note: "" }, { personaKey: "ana", goal: "g2", status: "reached", note: "" },
    { personaKey: "lee", goal: "g1", status: "reached", note: "" }, { personaKey: "lee", goal: "g2", status: "failed", note: "The invoice form never saved.", blockedBy: "product" },
  ],
  findings: [
    finding("ana:f1", "ana", { title: "Saving an invoice fails", observed: "A 500 page.", verdict: "confirmed", replay: { completed: true, observed: "The same 500 page.", blockedAt: null } }),
    finding("lee:f2", "lee", { title: "A typo on the button", observed: "It reads Sav.", verdict: "refuted", severity: "low" }),
  ],
});
const live = summary({
  status: "running", finishedAt: null, costUsd: 0.84,
  jobs: [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "leased", { persona_key: "lee" })],
  goals: [{ personaKey: "ana", goal: "g1", status: "reached", note: "" }, { personaKey: "ana", goal: "g2", status: "reached", note: "" }],
});
const render = (run: RunSummary) => renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run, view: runView(run) })) }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();
const head = (html: string) => html.match(/<header.*?<\/header>/)?.[0] ?? "";
const band = (html: string) => html.match(/<dl .*?<\/dl>/)?.[0] ?? "";
const activity = (html: string) => html.slice(html.indexOf('id="run-details"'));
const rows = (html: string, title: string) => (html.match(new RegExp(`>${title}</h2>.*?</section>`))?.[0] ?? "").split('<li id="finding-').slice(1).map((row) => row.slice(row.indexOf(">") + 1));

test("a finished run names its result, when it ended, and the actions to run again", () => {
  const html = render(finished);
  const top = head(html);
  expect(top).toMatch(/<h1[^>]*>1 defect confirmed<\/h1>/);
  expect(text(top)).toContain("Ana and Lee Park reported 2 problems: 1 confirmed and 1 ruled out. Confirmed means a second AI agent followed the same steps, not knowing what was wrong, and saw it too.");
  expect(text(top)).toContain("Finished 2026-09-25 19:59 UTC Where app.acme.test");
  expect(head(render(summary({ ...finished, execution: "own", savedPlan: { id: "plan-9", name: "Plan 2" } })))).toContain('href="/runs/new?project=project-1&amp;plan=plan-9"');
  const fromPr = { number: 4, mode: "change" as const, note: null, version: 2, reused: false, createdByRun: null, goals: [] };
  expect(head(render(summary({ ...finished, execution: "own", savedPlan: { id: "pr-plan-1", name: "PR #4 v2" }, prPlan: fromPr })))).toContain('href="/runs/new?project=project-1"');
  expect(top).toContain(">Run again");
  expect(top).not.toContain("Stop run");
});

test("the facts under the verdict are goals, spend, time and address; the report opens first and Setup keeps the rest", () => {
  const html = render(finished);
  expect(text(band(html))).toBe("Goals 3 of 4 worked Spent $0.35 of $2.00 Finished 2026-09-25 19:59 UTC Where app.acme.test");
  expect(html).toContain('id="run-findings" class="pt-7"');
  expect(html).toContain('id="run-timeline" hidden=""');
  expect(html).toContain('id="run-details" hidden=""');
  expect(text(activity(html))).toContain("Spent $0.35 of $2.00 Model deepseek/deepseek-v4.1-flash Started 2026-09-25 19:40 UTC Finished 2026-09-25 19:59 UTC Took 19 minutes");
  const priceless = text(activity(render(summary({ ...finished, tokenCap: 3_000_000, tokensUsed: 1_200_000 }))));
  expect(priceless).toContain("Spent 1.20M of 3.0M tokens, price unknown");
});

test("a run Trawler paid for says so next to its cost, live and finished", () => {
  expect(text(activity(render(summary({ ...finished, paidBy: "trawler", budgetUsd: 1 }))))).toContain("Spent $0.35 of $1.00, paid by Trawler");
  expect(text(render(summary({ ...live, paidBy: "trawler", budgetUsd: 1 })))).toContain("Spent $0.84 of $1.00, paid by Trawler");
  expect(text(activity(render(summary({ ...finished, paidBy: "trawler", tokenCap: 3_000_000, tokensUsed: 1_200_000 }))))).toContain("Spent 1.20M of 3.0M tokens, paid by Trawler, price unknown");
  expect(text(activity(render(finished)))).not.toContain("paid by Trawler");
});

test("a run says which people signed in with accounts provided by the CI job, and says nothing otherwise", () => {
  expect(text(activity(render(summary({ ...finished, providedAccounts: ["Daniel"] }))))).toContain("Daniel signs in with an account provided by the CI job.");
  expect(text(activity(render(summary({ ...live, providedAccounts: ["Daniel", "Priya"] }))))).toContain("Daniel, Priya sign in with accounts provided by the CI job.");
  expect(text(activity(render(finished)))).not.toContain("CI job");
});

test("a run whose pull request touches how people get accounts says who goes through the real sign-up, and says nothing otherwise", () => {
  const goals = [{ id: "pr-join", instruction: "a new colleague joins the team", personaId: "lee" }];
  const plan = { number: 482, mode: "both" as const, note: null, version: null, reused: false, createdByRun: null, goals };
  const both = text(activity(render(summary({ ...finished, providedAccounts: ["Daniel"], prPlan: { ...plan, signUps: ["Priya", "Tom"] } }))));
  expect(both).toContain("Daniel signs in with an account provided by the CI job.");
  expect(both).toContain("This pull request touches how people get accounts, so Priya, Tom go through the real sign-up instead of using the CI account.");
  expect(text(activity(render(summary({ ...finished, prPlan: { ...plan, signUps: ["Priya"] } }))))).toContain("so Priya goes through the real sign-up");
  expect(text(activity(render(summary({ ...finished, providedAccounts: ["Daniel"], prPlan: plan }))))).not.toContain("real sign-up");
  expect(text(activity(render(summary({ ...finished, prPlan: { ...plan, signUps: [] } }))))).not.toContain("real sign-up");
});

test("a confirmed defect shows its severity, person, title, what happened and Confirmed, and opens to its steps and what the second try saw", () => {
  const [row] = rows(render(finished), "Confirmed");
  const [summaryPart, details] = row!.split("</summary>");
  expect(text(summaryPart!)).toBe("high severity Ana Confirmed Saving an invoice fails A 500 page. Confirmed Show steps");
  expect(text(details!)).toContain("Steps to repeat 1 Open Invoices. 2 Save.");
  expect(text(details!)).toContain("Second try saw: The same 500 page.");
});

test("a defect several people found is one row naming each of them once, that opens to how each of the others found it, with their screen capture", () => {
  const html = render(summary({
    ...finished,
    findings: [
      ...finished.findings,
      finding("lee:f1", "lee", { title: "Invoice will not save", goal: "g2", reproduction: ["Open Invoices.", "Press Save twice."], sameAs: "ana:f1", screenshots: { reported: "11111111-1111-4111-8111-111111111111", replayed: null } }),
      finding("ana:f3", "ana", { title: "Save fails again", sameAs: "ana:f1" }),
      finding("ana:f4", "ana", { title: "Save fails once more", sameAs: "ana:f1" }),
    ],
  }));
  const [row] = rows(html, "Confirmed");
  expect(text(row!)).toMatch(/^high severity Ana Lee Park Saving an invoice fails /);
  expect(text(row!)).toContain("Ana was trying to: Get an account.");
  expect(text(row!)).toContain("Lee Park met it too: Invoice will not save Lee Park was trying to: Send an invoice. o 1 Open Invoices. 2 Press Save twice.");
  expect(text(row!)).toContain("Ana met it again: Save fails again");
  expect(row).toContain('href="/captures/11111111-1111-4111-8111-111111111111"');
  expect(text(head(html))).toContain("reported 2 problems: 1 confirmed and 1 ruled out.");
  expect(rows(html, "Confirmed")).toHaveLength(1);
  const [single] = rows(render(finished), "Confirmed");
  expect(single).not.toContain("Also reported by");
});

test("a defect the second try did not see is ruled out, with what it saw and no Confirmed mark", () => {
  const [row] = rows(render(finished), "Ruled out");
  expect(text(row!.split("</summary>")[0]!)).toBe("A typo on the button Lee Park Second try did the same steps and did not see it.");
  expect(row).not.toContain("Confirmed");
  const seen = render(summary({ ...finished, findings: [{ ...finished.findings[1]!, replay: { completed: true, observed: "The button reads Save.", blockedAt: null } }] }));
  expect(text(rows(seen, "Ruled out")[0]!)).toContain("Second try did the same steps and saw: The button reads Save.");
});

test("What they did lists each person with their score and every goal with its note", () => {
  const html = render(finished);
  const people = text(html.slice(html.indexOf('id="run-timeline"'), html.indexOf('id="run-details"')));
  expect(people).toContain("Who did what Ana Both goals worked. Worked: Get an account. Worked: Send an invoice.");
  expect(people).toContain("Lee Park 1 of 2 goals worked. Worked: Get an account. Did not work: Send an invoice. The product stopped them. The invoice form never saved.");
});

test("a live run says who is using the product, what was spent, what happens right now and each person's progress, and can be stopped", () => {
  const html = render(live);
  expect(text(head(html))).toBe("Lee Park is using app.acme.test You can close this page. The run keeps going, and the report will be here. Stop run Goals 2 of 4 worked so far Spent $0.84 of $2.00 Started 2026-09-25 19:40 UTC Where app.acme.test Live. Lee Park is using app.acme.test.");
  expect(html).toContain('id="run-findings" hidden=""');
  expect(text(html)).toContain("Lee Park Just went in Trying: Get an account.");
  expect(text(html)).toContain("Ana Done, 2 of 2 worked Lee Park Now, 0 of 2 worked");
  expect(text(html)).toContain("Goals so far Ana Both goals worked.");
  expect(html).toMatch(/<button type="button" aria-expanded="false" aria-controls="every-step"[^>]*>Show every step</);
  expect(html).toContain('<div id="every-step" hidden=""');
  expect(text(html)).toContain("Lee Park Working now. 0 of 2 worked so far. Not finished: Get an account.");
  expect(html).not.toContain("Run again");
  expect(text(render(summary({ ...live, status: "queued", jobs: [] })))).toContain("Waiting for a runner Most runs start within a minute.");
});

test("each person's line says how far they got, in every state", () => {
  const goal = (status: string | null) => ({ id: "g", goal: "Get an account.", status, note: "", blockedBy: null });
  const line = (state: string, goals: Array<ReturnType<typeof goal>>, over = {}) => personLine({ id: "p", name: "P", state, error: null, hadTurn: true, defects: 0, friction: 0, goals, ...over } as Parameters<typeof personLine>[0]);
  expect(line("finished", [goal("reached"), goal(null)])).toBe("1 of 2 goals worked.");
  expect(line("reached", [goal("reached")])).toBe("The goal worked.");
  expect(line("reached", [goal("reached"), goal("reached")])).toBe("Both goals worked.");
  expect(line("reached", [goal("reached"), goal("reached"), goal("reached")])).toBe("All 3 goals worked.");
  expect(line("missed", [goal("failed")])).toBe("The goal did not work.");
  expect(line("finished", [goal(null)])).toBe("Left without trying a goal.");
  expect(line("failed", [goal(null)], { error: "the page did not load" })).toBe("Could not finish: the page did not load");
  expect(line("failed", [goal(null)])).toBe("Could not finish.");
  expect(line("cancelled", [goal("reached"), goal(null)])).toBe("Stopped before the end. 1 of 2 goals worked.");
  expect(line("cancelled", [goal(null)], { hadTurn: false })).toBe("Stopped before their turn.");
  expect(line("waiting", [goal(null)], { hadTurn: false })).toBe("Waiting for their turn.");
  expect(line("waiting", [goal("reached"), goal(null)])).toBe("Waiting for their next turn. 1 of 2 worked so far.");
  expect(line("standby", [goal("reached")])).toBe("Done, and staying around in case the others need them.");
  expect(line("exploring", [goal("reached"), goal(null)])).toBe("Working now. 1 of 2 worked so far.");
});

test("a goal that was not reached says what stopped the person, and only a block by the product counts as checked", () => {
  const view = runView(summary({
    status: "succeeded",
    personas: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    goalTexts: [{ id: "g1", instruction: "Get an account.", personaId: "a" }, { id: "g2", instruction: "Send an invoice.", personaId: "a" }, { id: "g3", instruction: "Open the setup screen.", personaId: "b" }, { id: "g4", instruction: "Read the invitation mail.", personaId: "b" }],
    jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "succeeded", { persona_key: "b" })],
    goals: [
      { personaKey: "a", goal: "g1", status: "reached", note: "" }, { personaKey: "a", goal: "g2", status: "failed", note: "Save gives a 500.", blockedBy: "product" },
      { personaKey: "b", goal: "g3", status: "failed", note: "No link leads there.", blockedBy: "person" }, { personaKey: "b", goal: "g4", status: "failed", note: "No mail inbox here.", blockedBy: "setup" },
    ],
  }));
  const verdict = verdictOf(summary({}), view, "Acme");
  expect(verdict).toEqual({ headline: "1 of 4 goals worked", lead: "Nobody reported a defect. Not checked: 1 because the setup lacked what it needed, 1 because a person could not find the way." });
  const html = render(summary({ ...finished, personas: [{ id: "a", name: "A" }, { id: "b", name: "B" }], goalTexts: view.personas.flatMap((p) => p.goals.map((g) => ({ id: g.id, instruction: g.goal, personaId: p.id }))), jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "succeeded", { persona_key: "b" })], goals: view.personas.flatMap((p) => p.goals.flatMap((g) => (g.status ? [{ personaKey: p.id, goal: g.id, status: g.status, note: g.note, ...(g.blockedBy ? { blockedBy: g.blockedBy } : {}) }] : []))), findings: [] }));
  expect(text(html)).toContain("Send an invoice. The product stopped them. Save gives a 500.");
  expect(text(html)).toContain("Open the setup screen. They could not find the way. No link leads there.");
  expect(text(html)).toContain("Read the invitation mail. The setup lacked what it needed. No mail inbox here.");
  expect(text(band(html))).toContain("Goals 1 of 4 worked");
});

test("a run that has ended can be run again, and one still going cannot", () => {
  for (const status of ["succeeded", "stopped_budget", "failed", "cancelled"]) {
    const top = head(render(summary({ ...finished, status })));
    expect(top).toContain(">Run again<");
    expect(top).not.toContain("Start run");
  }
  for (const status of ["queued", "running"]) {
    const html = render(summary({ ...live, status }));
    expect(html).not.toContain("Run again");
    expect(html).not.toContain("Start run");
  }
});

test("a run that came from CI offers no Run again and says to start it from there; a hosted run is unchanged and a live run says nothing", () => {
  const came = "This run came from CI. Start it again from there.";
  for (const status of ["succeeded", "failed", "cancelled"]) {
    const html = render(summary({ ...finished, status, execution: "own" }));
    expect(html).not.toContain("Run again");
    expect(html).toContain(came);
    expect(head(html)).toContain(">Start run</a>");
  }
  expect(render(summary({ ...finished, execution: "hosted" }))).not.toContain(came);
  expect(render(summary({ ...live, execution: "own" }))).not.toContain(came);
});

test("every defect counts as reported whatever the replay made of it, friction does not, and a defect the judge left without a verdict can be judged again", () => {
  const html = render(summary({
    ...finished,
    jobs: [...finished.jobs, job("judge", "failed", { finding_key: "x:d4", error: "the judge timed out" })],
    findings: [
      finding("x:d1", "ana", { verdict: "confirmed" }), finding("x:d2", "ana", { verdict: "refuted" }), finding("x:d3", "ana", { verdict: "inconclusive" }),
      finding("x:d4", "ana", { title: "Export is empty" }), finding("x:d5", "ana"), finding("x:f1", "ana", { kind: "friction" }),
    ],
  }));
  expect(text(head(html))).toContain("Ana reported 6 problems: 1 confirmed, 3 not settled, 1 rough edge and 1 ruled out.");
  expect(rows(html, "Ruled out")).toHaveLength(1);
  const [unjudged] = rows(html, "Not settled");
  expect(text(unjudged!.split("</summary>")[0]!)).toBe("Export is empty high severity Ana Failed: the judge timed out");
  expect(rows(html, "Not settled").map((row) => text(row.split("</summary>")[0]!).split(" 01 ")[0])).toHaveLength(3);
  expect(unjudged).toMatch(/<button type="button"[^>]*>Check again<\/button>/);
});

const did = (id: string, personaKey: string | null, text: string, kind = "role_session") => ({ id, at: new Date("2026-09-25T19:41:00Z"), personaKey, kind, text });

test("while a run is live, each person inside shows their latest action, what they are trying and what came before", () => {
  const both = summary({
    ...live, goals: [],
    jobs: [job("role_session", "leased", { persona_key: "ana" }), job("role_session", "leased", { persona_key: "lee" })],
    activity: [did("3", "ana", "Opened the invoices page."), did("2", "lee", "Chose a password."), did("1", "ana", "Signed up.")],
  });
  expect(scenesOf(both, runView(both)).map((s) => [s.name, s.line, s.aim, s.earlier.map((a) => a.text)])).toEqual([
    ["Ana", "Opened the invoices page.", "Trying: Get an account.", ["Signed up."]],
    ["Lee Park", "Chose a password.", "Trying: Get an account.", []],
  ]);
  const html = render(both);
  expect(html).toMatch(/aria-label="Who to watch".*aria-pressed="true".*Ana.*aria-pressed="false".*Lee Park/);
  expect(html).toContain(">Opened the invoices page</p>");
});

test("once the people are done, the second try and the comparison take their place, and before anyone starts the page says nobody is inside", () => {
  const found = { ...live, findings: [finding("ana:f1", "ana", { title: "Save fails" })] };
  const gone = [job("role_session", "succeeded", { persona_key: "ana" }), job("role_session", "succeeded", { persona_key: "lee" })];
  const trying = summary({ ...found, jobs: [...gone, job("replay", "leased", { finding_key: "ana:f1" })], activity: [did("1", null, "Pressed Save.", "replay")] });
  expect(scenesOf(trying, runView(trying))).toMatchObject([{ name: "Second try", line: "Pressed Save.", aim: "Checking: Save fails" }]);
  expect(text(render(trying))).toContain("Second try 0 of 1 problem tried again");
  const comparing = summary({ ...found, jobs: [...gone, job("replay", "succeeded", { finding_key: "ana:f1" }), job("judge", "leased", { finding_key: "ana:f1" })] });
  expect(scenesOf(comparing, runView(comparing))).toMatchObject([{ name: "Second try", line: "Comparing what both tries saw", aim: "Checking: Save fails" }]);
  expect(text(render(summary({ ...live, status: "queued", jobs: [], goals: [] })))).toContain("Nobody is inside your app right now");
});

test("what happened is cut at two lines until the finding opens, long words wrap, and the steps come before the buttons", () => {
  const [row] = rows(render(finished), "Confirmed");
  expect(row).toMatch(/<span class="line-clamp-2 [^"]*\bgroup-open:hidden\b[^"]*">A 500 page\.<\/span>/);
  expect(row).toMatch(/<div class="defect-text [^"]*\bwrap-anywhere\b[^"]*">/);
  expect(text(row!.split("</summary>")[1]!)).toMatch(/^Ana was trying to: .*Steps to repeat .*Copy as issue Not a bug$/);
});

test("the first confirmed defect opens as the stage with both captures, later ones stay cards, and one without a capture has no window", () => {
  const html = render(summary({
    findings: [
      finding("ana:f1", "ana", { title: "Save fails", quote: "It never saves.", verdict: "confirmed", url: "https://app.acme.test/invoices", replay: { completed: true, observed: "Internal Server Error", blockedAt: null }, screenshots: { reported: "11111111-1111-4111-8111-111111111111", replayed: "22222222-2222-4222-8222-222222222222" } }),
      finding("ana:f2", "ana", { title: "Load fails", verdict: "confirmed" }),
    ],
  }));
  const [saved, loaded] = rows(html, "Confirmed");
  expect(saved).toMatch(/^<details open="" data-opened="auto"/);
  expect(text(saved!)).toContain("app.acme.test/invoices");
  expect(text(saved!)).toContain("Ana said “It never saves.”");
  expect(text(saved!)).toContain("Second try saw Internal Server Error");
  for (const id of ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]) expect(saved).toContain(`src="/api/artifacts/${id}"`);
  expect(loaded).toMatch(/^<details (?!open)/);
  expect(loaded).not.toContain("<figure");
  expect(saved).toMatch(/<button [^>]*bg-action[^>]*>Copy as issue/);
  expect(loaded).not.toMatch(/bg-action/);
});

test("a person on standby shows as on standby while their job is leased, and not once it completes", () => {
  const standing = job("role_session", "leased", { persona_key: "ana", on_standby: true });
  const goals = live.goals;
  const onStandby = render({ ...live, jobs: [standing, job("role_session", "leased", { persona_key: "lee" })], goals, activity: [] });
  expect(text(onStandby)).toContain("Ana Done, and staying around in case the others need them.");
  expect(text(onStandby)).toContain("Ana Standing by, 2 of 2 worked");
  const after = render({ ...live, jobs: [{ ...standing, status: "succeeded", on_standby: false }, job("role_session", "leased", { persona_key: "lee" })], goals });
  expect(text(after)).not.toContain("staying around");
});

test("a defect whose replay failed is not judged, its row gives the reason, and the opened row keeps the whole of it", () => {
  const error = `the browser failed 3 times in a row; last error: ${"x".repeat(300)}`;
  const html = render(summary({ ...finished, jobs: [...finished.jobs, job("replay", "failed", { finding_key: "x:d1", error })], findings: [finding("x:d1", "ana", { title: "Export is empty" })] }));
  const [row] = rows(html, "Not settled");
  expect(text(row!.split("</summary>")[0]!)).toBe(`Export is empty high severity Ana The second try failed: ${error}`);
  expect(text(row!.split("</summary>")[1]!)).toContain(`Why it is not settled: The second try failed: ${error}`);
});

test("a finding shows the page it was reported on and the person's own words, and one reported before either existed shows neither", () => {
  const html = render(summary({
    ...finished,
    findings: [
      finding("ana:f1", "ana", { title: "Saving an invoice fails", verdict: "confirmed", url: "https://app.acme.test/invoices/new?step=2", quote: "I saved it twice and still have nothing." }),
      finding("lee:f2", "lee", { title: "An old finding", verdict: "confirmed" }),
    ],
  }));
  const [first, second] = rows(html, "Confirmed").map(text);
  expect(first).toContain("Page: /invoices/new?step=2");
  expect(first).toContain("Ana said: “I saved it twice and still have nothing.”");
  expect(second).toContain("An old finding");
  expect(second).not.toContain("Page:");
  expect(second).not.toContain("said");
});

test("a defect others reported too shows each report's page and words, under the name of who said them", () => {
  const html = render(summary({
    ...finished,
    findings: [
      finding("ana:f1", "ana", { title: "Saving an invoice fails", verdict: "confirmed" }),
      finding("lee:f1", "lee", { title: "Save does nothing", sameAs: "ana:f1", url: "https://app.acme.test/invoices/7", quote: "Nothing happened when I saved." }),
    ],
  }));
  const row = text(rows(html, "Confirmed")[0]!);
  expect(row).toContain("Page: /invoices/7");
  expect(row).toContain("Lee Park said: “Nothing happened when I saved.”");
});

test("a confirmed defect a person filed as friction says so, and a defect they filed as one does not", () => {
  const run = summary({ ...finished, findings: [
    finding("ana:f1", "ana", { title: "Balance has no history", verdict: "confirmed", filedAs: "friction", replay: { completed: true, observed: "No transactions found", blockedAt: null } }),
    finding("lee:f2", "lee", { title: "Saving an invoice fails", verdict: "confirmed", filedAs: null, replay: { completed: true, observed: "A 500 page.", blockedAt: null } }),
    finding("lee:f3", "lee", { kind: "friction", title: "Confirmation shows no balances", verdict: "refuted", filedAs: "friction", severity: "low" }),
  ] });
  const said = text(render(run)).match(/called it a rough edge, but it kept them from a goal/g);
  expect(text(render(run))).toContain("Ana called it a rough edge, but it kept them from a goal, so Trawler tried it again too.");
  expect(said).toHaveLength(1);
});

test("a run whose browser could not load parts of the product names each address and cause, live and finished, says it is the environment and links to the fix", () => {
  const failures = [{ origin: "http://localhost:3000", cause: "net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS" }, { origin: "http://localhost:4000", cause: "net::ERR_CONNECTION_REFUSED" }];
  for (const run of [summary({ ...finished, browserFailures: failures }), summary({ ...live, browserFailures: failures })]) {
    const html = render(run);
    const t = text(html);
    expect(t).toContain("The browser could not load parts of the product");
    expect(t).toContain("often come from where the product runs rather than from the product itself");
    expect(t).not.toContain("were told");
    expect(t).toContain("http://localhost:3000 · net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS");
    expect(t).toContain("http://localhost:4000 · net::ERR_CONNECTION_REFUSED");
    expect(html).toContain('href="https://usetrawler.com/docs/reference/troubleshooting/#the-browser-could-not-load-parts-of-the-product"');
  }
  expect(text(render(finished))).toContain("Saving an invoice fails");
  expect(text(render(finished))).not.toContain("could not load");
});

test("a run stopped by bot protection says which check blocked Trawler and where, live and finished, and links to how to let Trawler through", () => {
  const met = { vendor: "Cloudflare", url: "https://app.acme.test/register.htm?step=2" };
  for (const run of [summary({ ...finished, botProtection: met }), summary({ ...live, botProtection: met })]) {
    const html = render(run);
    expect(text(html)).toContain("Bot protection stopped Trawler Cloudflare's bot protection blocked Trawler's browser at /register.htm . It stops automated browsers, so what lies behind it could not be tried, and it is not reported as a defect.");
    expect(html).toContain('href="https://usetrawler.com/docs/reference/troubleshooting/#bot-protection-stopped-trawler"');
  }
  expect(text(render(finished))).not.toContain("Bot protection");
  const captcha = text(render(summary({ ...finished, botProtection: { vendor: "reCAPTCHA", url: "https://app.acme.test/join", kind: "captcha" } })));
  expect(captcha).toContain("A captcha stopped a second try reCAPTCHA guards a form at /join . Trawler's browser does not load captchas, so the second try could not send the form or check its report, and that report is not confirmed.");
  expect(captcha).toContain("turn the captcha off for this staging copy");
});


test("every finding of a finished run opens to Not a bug, in every section, and none does while the run is live", () => {
  const html = render(summary({
    ...finished,
    jobs: [...finished.jobs, job("judge", "failed", { finding_key: "x:judge-failed", error: "the judge timed out" })],
    findings: [
      ...finished.findings, finding("ana:fr", "ana", { kind: "friction", title: "Hard to find Export" }), finding("x:open", "ana", { verdict: "inconclusive" }),
      finding("x:judge-failed", "ana"), finding("x:unjudged", "ana"),
    ],
  }));
  const all = ["Confirmed", "Not settled", "Rough edges", "Ruled out"].flatMap((group) => rows(html, group).map((row) => [group, row] as const));
  expect(all).toHaveLength(6);
  for (const [group, row] of all) expect(row.split("</summary>")[1], group).toMatch(/>Copy as issue<\/button>.*?<div class="min-w-0 has-\[form\]:basis-full"><button type="button"[^>]*>Not a bug<\/button><\/div><\/div>/);
  expect(render(summary({ ...live, findings: finished.findings }))).not.toContain(">Not a bug<");
});

test("a finding marked not a bug leaves its section and the counts for its own, with the reason, who and when, and Undo", () => {
  const marked = (by: string | null) => ({ reason: "Saving twice is on purpose.", userId: "u1", at: new Date("2026-10-02T10:00:00Z"), by, matched: null });
  const html = render(summary({
    ...finished,
    findings: [
      finding("ana:f1", "ana", { title: "Saving an invoice fails", verdict: "confirmed", dismissal: marked("ana@acme.test") }),
      finding("lee:f3", "lee", { title: "Saving an invoice fails too", sameAs: "ana:f1", verdict: "confirmed" }),
      finding("ana:f2", "ana", { title: "Export is empty", verdict: "confirmed" }),
      finding("lee:fr", "lee", { kind: "friction", title: "Hard to find Export", dismissal: marked(null) }),
    ],
  }));
  expect(head(html)).toMatch(/<h1[^>]*>1 defect confirmed<\/h1>/);
  expect(text(head(html))).toContain("reported 3 problems: 1 confirmed and 2 ruled out.");
  expect(rows(html, "Confirmed").map((row) => text(row.split("</summary>")[0]!))).toEqual(["high severity Ana Confirmed Export is empty o Confirmed Show steps"]);
  expect(html).not.toContain(">Rough edges<");
  const [first, second] = rows(html, "Ruled out");
  expect(text(first!.split("</summary>")[0]!)).toBe("Saving an invoice fails Ana Lee Park");
  expect(text(first!.split("</details>").at(-1)!)).toBe("Not a bug, because: Saving twice is on purpose. Marked by ana@acme.test on 2026-10-02 10:00 UTC . Undo : Saving an invoice fails");
  expect(first).not.toContain(">Not a bug</button>");
  expect(text(second!.split("</details>")[1]!)).toContain("Marked by a former member on");
  expect(text(html)).toContain("Ruled out Nothing to fix. The next run is told why.");
  expect(first).toMatch(/<span class="min-w-0 wrap-anywhere text-muted">Marked by ana@acme.test/);
});

test("each person beside a finished run's findings leads to what they did, and the story can be narrowed to them by its own address", () => {
  const html = render(finished);
  expect(html).toMatch(/<button type="button"[^>]*>What Ana did<\/button>/);
  expect(html).toMatch(/<button type="button"[^>]*>What Lee Park did<\/button>/);
  expect(html).toMatch(/<button id="trail-ana" type="button" aria-pressed="false"/);
  expect(html).toMatch(/<button type="button" aria-pressed="true"[^>]*>Everyone<\/button>/);
});

test("the bot protection notice shows a masked page readably, and no page when there is none", () => {
  const masked = text(render(summary({ ...finished, botProtection: { vendor: "Cloudflare", url: "https://app.acme.test/reset/%E2%80%A2%E2%80%A2%E2%80%A2?x=1" } })));
  expect(masked).toContain("Cloudflare's bot protection blocked Trawler's browser at /reset/••• . It stops");
  expect(text(render(summary({ ...finished, botProtection: { vendor: "Cloudflare", url: "" } })))).toContain("Cloudflare's bot protection blocked Trawler's browser. It stops");
});

test("friction replayed as a possible defect whose judge gave no verdict can be judged again, says why it was replayed, and is not counted as reported", () => {
  const html = render(summary({
    ...finished,
    jobs: [...finished.jobs, job("judge", "failed", { finding_key: "ana:fr", error: "No output generated." })],
    findings: [finished.findings[0]!, finding("ana:fr", "ana", { kind: "friction", filedAs: "friction", title: "Balance has no history", replay: { completed: true, observed: "No transactions.", blockedAt: null } }), finding("lee:fr", "lee", { kind: "friction", title: "Menu is hard to find" })],
  }));
  const [row] = rows(html, "Not settled");
  expect(text(row!.split("</summary>")[0]!)).toBe("Balance has no history high severity Ana Failed: No output generated.");
  expect(row).toContain("Ana called it a rough edge, but it kept them from a goal, so Trawler tried it again too.");
  expect(row).toMatch(/<button type="button"[^>]*>Check again<\/button>/);
  expect(rows(html, "Rough edges").map((r) => text(r.split("</summary>")[0]!))).toEqual(["Menu is hard to find high severity Lee Park o"]);
  expect(text(head(html))).toContain("reported 3 problems: 1 confirmed, 1 not settled and 1 rough edge.");
});

test("an account the beta list will refuse is told so in place of Run again and Check again, and Start run stays", () => {
  const message = "Hosted runs are in private beta. Write to contact@usetrawler.com to get access.";
  const run = summary({ ...finished, jobs: [...finished.jobs, job("judge", "failed", { finding_key: "x:d4", error: "the judge timed out" })], findings: [...finished.findings, finding("x:d4", "ana", { title: "Export is empty" })] });
  const html = renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run, view: runView(run) })), closedBeta: message }));
  expect(html).not.toMatch(/>Run again/);
  expect(html).toContain(">Start run</a>");
  expect(html).toContain(`<p class="max-w-md notice notice-warn text-sm">${message}</p>`);
  const [unjudged] = rows(html, "Not settled");
  expect(unjudged).not.toContain(">Check again</button>");
  expect(unjudged).toContain(`<p class="text-muted">${message}</p>`);
  expect(render(run)).toMatch(/>Run again/);

  const liveRun = summary({ ...live, findings: finished.findings });
  expect(renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run: liveRun, view: runView(liveRun) })), closedBeta: message }))).not.toContain(message);
  const judging = summary({ ...finished, jobs: [...finished.jobs, job("judge", "queued", { finding_key: "x:d4", requested: true })], findings: [...finished.findings, finding("x:d4", "ana", { title: "Export is empty" })] });
  const [beingJudged] = rows(renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run: judging, view: runView(judging) })), closedBeta: message })), "Not settled");
  expect(beingJudged).toContain("Checking again…");
  expect(beingJudged).not.toContain(message);
});

test("a finding Trawler marked not a bug says so and links to the earlier mark it matches, with Undo", () => {
  const html = render(summary({
    ...finished,
    findings: [finding("ana:f1", "ana", { title: "Checkout refuses my postcode", verdict: "confirmed", dismissal: { reason: "We deliver to a fixed list.", userId: "trawler", at: new Date("2026-10-03T10:00:00Z"), by: null, matched: { runNumber: 3, findingKey: "lee:f2" } } })],
  }));
  const [row] = rows(html, "Ruled out");
  expect(row).toContain('Marked by Trawler: it matches a finding marked not a bug in <a href="/runs/0003#finding-lee%3Af2" class="underline underline-offset-4 hover:text-ink">Run 0003</a>.');
  expect(row).toContain("Not a bug, because: </span>We deliver to a fixed list.");
  expect(row).toMatch(/>Undo<span class="sr-only">/);
  expect(row).not.toContain("a former member");
});

test("the breadcrumb links to the plan used by this run", () => {
  expect(render(summary({ ...finished, savedPlan: { id: null, name: "Invitations" } }))).toMatch(/<a href="\/runs\/0007\/plan"[^>]*>Invitations<\/a>/);
  expect(render(summary({ ...finished, planName: null }))).not.toContain("Invitations");
});

test("a run planned for a pull request says on top of its timeline what it checked: the goals Trawler wrote, per person, or why it did not plan", () => {
  const goals = [{ id: "pr-export", instruction: "all invoices of last month come out as one spreadsheet", personaId: "lee" }];
  const html = render(summary({ ...finished, prPlan: { number: 482, mode: "both", note: null, version: null, reused: false, createdByRun: null, goals } }));
  const timeline = html.slice(html.indexOf('id="run-timeline"'), html.indexOf('id="run-details"'));
  const section = text(timeline.slice(0, timeline.indexOf("</section>")));
  expect(section).toContain("What this run checked Goals Trawler wrote for PR #482, added to the project's plan, which runs as it is.");
  expect(section).toContain("Lee Park all invoices of last month come out as one spreadsheet");
  expect(section).not.toMatch(/wants|lead|Plan v/);
  expect(text(render(summary({ ...finished, prPlan: { number: 482, mode: "change", note: null, version: null, reused: false, createdByRun: null, goals } })))).toContain("Goals Trawler wrote for PR #482 from its title, description and changed files. Only these run; the project's own plan does not.");
  expect(text(render(summary({ ...finished, prPlan: { number: 482, mode: "both", note: "Nothing in this pull request points at a feature, so the project's plan ran as it is.", version: null, reused: false, createdByRun: null, goals: [] } })))).toContain("What this run checked Nothing in this pull request points at a feature");
  expect(text(render(summary({ ...live, prPlan: { number: 482, mode: "change", note: null, version: null, reused: false, createdByRun: null, goals: [] } })))).toContain("What this run checks Trawler is reading PR #482 to choose who tries what.");
  expect(text(render(summary({ ...finished, prPlan: { number: 482, mode: "both", note: null, version: 2, reused: true, createdByRun: 31, goals } })))).toContain("PR #482 v2 · reused from Run 0031");
  expect(text(render(summary({ ...finished, status: "cancelled", prPlan: { number: 482, mode: "change", note: null, version: null, reused: false, createdByRun: null, goals: [] } })))).toContain("What this run checked The run ended before Trawler chose goals for PR #482.");
  expect(text(render(summary({ ...finished, prPlan: { number: null, mode: "both", note: null, version: 1, reused: false, createdByRun: 7, goals } })))).toContain("Pull request plan v1 · written in this run");
  const written = render(summary({ ...finished, prPlan: { number: 482, mode: "both", note: null, version: 1, reused: false, createdByRun: 7, goals } }));
  expect(text(written)).toContain("PR #482 v1 · written in this run");
  expect(written).toContain('href="/runs/0007/plan"');
  expect(text(activity(written))).toContain("Pull request plan 1 goal Trawler wrote for PR #482");
  expect(activity(written)).toContain('href="#pr-plan"');
  expect(text(render(finished))).not.toContain("PR #");
});

test("a run from a pull request names the change under the verdict and keeps PR metadata in Details", () => {
  const pr = { number: 593, title: "feat: a Free organisation holds ten members", url: "https://github.com/acme/shop/pull/593", repository: "acme/shop", branch: "bp-948/free-member-cap", commit: "a1b2c3d4e5f6" };
  const html = render(summary({ ...finished, pullRequest: pr }));
  const top = head(html);
  expect(text(top)).toContain("feat: a Free organisation holds ten members");
  expect(text(activity(html))).toContain("acme/shop, bp-948/free-member-cap, a1b2c3d");
  expect(activity(html)).toContain('href="https://github.com/acme/shop/pull/593"');
  expect(top).not.toContain("PR #593");
});

test("the pull request subject links only to web addresses and is absent for other runs", () => {
  const unsafe = activity(render(summary({ ...finished, pullRequest: { number: 5, title: "t", url: "javascript:alert(1)", repository: null, branch: null, commit: null } })));
  expect(text(unsafe)).toContain("PR #5 t");
  expect(unsafe).not.toMatch(/href="javascript:/);
  expect(unsafe).not.toContain("alert(1)");
  expect(text(head(render(finished)))).not.toContain("PR #");
});

test("a pull request plan quotes the brief Trawler wrote for the people, credited to the pull request", () => {
  const prPlan = { number: 12, mode: "change" as const, note: null, version: 1, reused: false, createdByRun: 7, brief: "A member can now ask to cancel a charge.", goals: [{ id: "pr-goal-1", instruction: "Your request reaches Ola.", personaId: "ana" }] };
  const html = text(render(summary({ ...finished, prPlan })));
  expect(html).toContain("A member can now ask to cancel a charge. From PR #12, written by Trawler for the people");
  expect(text(render(summary({ ...finished, prPlan: { ...prPlan, brief: undefined } })))).not.toContain("written by Trawler for the people");
});

test("a run started over MCP says which assistant started it, for whom, and a run started any other way says nothing of it", () => {
  const via = { kind: "mcp" as const, client: "Claude Code", clientHost: "claude.ai", person: "Ana Lopez" };
  expect(text(activity(render(summary({ startedVia: via }))))).toContain("Started by Claude Code (claude.ai) for Ana Lopez, over MCP");
  expect(text(head(render(finished)))).not.toContain("Started over MCP");
});

test("a run an assistant stopped says who stopped it", () => {
  const via = { kind: "mcp" as const, client: "Claude Code", clientHost: null, person: "Lee Park" };
  const stopped = summary({ status: "cancelled", cancelReason: "stopped_over_mcp", stoppedVia: via });
  expect(head(render(stopped))).toMatch(/<h1[^>]*>Stopped by Claude Code for Lee Park over MCP<\/h1>/);
});

test("a run skipped because nothing in the change shows in the UI says so in a short headline, with no empty tabs, and opens on its details", () => {
  const prPlan = { number: 13, mode: "change" as const, note: "Nothing in this change can be tested through the product's UI.", version: null, reused: false, createdByRun: null, goals: [] };
  const html = render(summary({ status: "cancelled", cancelReason: "nothing_to_test", prPlan, pullRequest: { number: 13, title: "chore: store amounts as grosze", url: null, repository: "acme/app", branch: null, commit: null } as RunSummary["pullRequest"] }));
  expect(head(html)).toMatch(/<h1[^>]*>Nothing to test in the UI<\/h1>/);
  expect(text(head(html))).toContain("Nothing in this change can be tested through the product's UI.");
  expect(html).not.toContain('id="pr-plan"');
  expect(html).toMatch(/<nav aria-label="Run report" hidden=""/);
  expect(html).toContain('id="run-findings" hidden=""');
  expect(html).toContain('id="run-timeline" hidden=""');
  expect(html).toMatch(/id="run-details" class="pt-7"/);
  expect(text(activity(html))).toContain("Pull request PR #13 chore: store amounts as grosze");
});

test("the details list the cost, models, times, who started the run and how long it took", () => {
  const html = text(activity(render(summary({ ...finished, judgeModel: "anthropic/claude-sonnet-5.5", execution: "own" }))));
  expect(html).toContain("Spent $0.35 of $2.00 Model deepseek/deepseek-v4.1-flash Model that compares the tries anthropic/claude-sonnet-5.5 Started 2026-09-25 19:40 UTC Finished 2026-09-25 19:59 UTC Took 19 minutes Started by Your CI job");
  expect(text(activity(render(live)))).not.toContain("Finished");
});

test("the details name the member who started a run in the app, and fall back when they have left", () => {
  const named = renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run: finished, view: runView(finished) })), startedBy: "Ana Lopez" }));
  expect(text(activity(named))).toContain("Started by Ana Lopez, in the app");
  expect(text(activity(render(finished)))).toContain("Started by A member of this workspace, in the app");
});

test("the details name an API token as the starter, and a run that never started says when it was created and gives no duration", () => {
  expect(text(activity(render(summary({ ...finished, origin: "api" }))))).toContain("Started by An API token");
  const queuedThenStopped = text(activity(render(summary({ ...finished, status: "cancelled", startedAt: null }))));
  expect(queuedThenStopped).not.toContain("Took");
  expect(queuedThenStopped).toContain("Created 2026-09-25 19:40 UTC");
  expect(queuedThenStopped).not.toContain("Started 2026");
});

test("a finished run without a single report shows what each person checked instead of an empty list", () => {
  const findings = (html: string) => html.slice(html.indexOf('id="run-findings"'), html.indexOf('id="run-timeline"'));
  const calm = summary({ ...finished, findings: [], goals: [
    { personaKey: "ana", goal: "g1", status: "reached", note: "Signed up as ana-1 and landed on Invoices." },
    { personaKey: "lee", goal: "g2", status: "failed", note: "No Send button.", blockedBy: "product" },
  ] });
  const shown = text(findings(render(calm)));
  expect(text(head(render(calm)))).toContain("1 of 4 goals worked Nobody reported a defect.");
  expect(shown).toContain("What they tried, and what they saw Ana 1 of 2 goals worked.");
  expect(shown).toContain("Worked: Get an account. Signed up as ana-1 and landed on Invoices.");
  expect(shown).toContain("The product stopped them. No Send button.");
  expect(shown).toContain("What Ana did");
  expect(text(findings(render(finished)))).not.toContain("What they tried");
  expect(text(findings(render(live)))).toContain("Nobody has reported anything yet.");
});

test("a run that failed before anyone tried a goal leads with the cause, what to do about it and who did not get in", () => {
  const people = { goalTexts: [{ id: "g1", instruction: "Get an account." }], personas: [{ id: "a", name: "Ana" }, { id: "b", name: "Lee" }], goals: [], findings: [] };
  const broken = (error: string, stopped_by: string | null = null) => summary({ status: "failed", ...people, jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "failed", { persona_key: "b", error, stopped_by })] });
  const html = render(broken("502 Bad Gateway"));
  expect(text(head(html))).toContain("502 Bad Gateway This says nothing about defects in app.acme.test. Goals none of 2 tried");
  expect(text(html)).toContain("Check the address, then run it again 1 Open app.acme.test (opens in a new tab) in your own browser.");
  expect(text(html)).toContain("Nobody got to these Nothing was lost. The next run tries all of them. Ana 1 goal Lee 1 goal");
  expect(text(html)).toContain("Left without trying a goal.");
  expect(html.match(/>Run again</g)).toHaveLength(1);
  const model = text(render(broken("the model did not answer within 3 minutes", "error")));
  expect(model).toContain("Check your AI key, then run it again 1 Open your AI key and model in Settings.");
  const long = text(render(broken(`page.goto failed ${"x".repeat(200)}`)));
  expect(long).toContain("This run could not finish This says nothing about defects");
  expect(long).toContain("Lee got this from app.acme.test page.goto failed");
});

test("a run that ended without a confirmed defect says what that means", () => {
  const goals = (n: number) => finished.goals.slice(0, n);
  const says = (over: Partial<RunSummary>) => { const run = summary({ ...finished, findings: [], ...over }); return verdictOf(run, runView(run), "Acme"); };
  expect(says({ goals: finished.goals.map((g) => ({ ...g, status: "reached" as const })) })).toEqual({ headline: "All 4 goals worked", lead: "Nobody found a defect in the 4 things this plan tries. It says nothing about the parts nobody tried." });
  expect(says({ goals: goals(1) })).toEqual({ headline: "Only 1 of 4 goals were checked", lead: "Nobody found a defect. Not checked: 3 not finished. So this run cannot say the change works." });
  expect(says({ goals: [] }).headline).toBe("No defects found");
  expect(says({ findings: [finished.findings[1]!] })).toEqual({ headline: "No defect was confirmed", lead: "Lee Park reported 1 problem and it was ruled out. A second AI agent followed the same steps and did not see the defects." });
  expect(says({ status: "stopped_budget", findings: [finished.findings[0]!] }).lead).toMatch(/^The run stopped at its spending limit, so not everything was tried\. Ana reported 1 problem/);
  expect(says({ status: "cancelled", cancelReason: "stopped", goals: [] })).toEqual({ headline: "Someone stopped this run", lead: "This says nothing about defects in Acme." });
  expect(says({ status: "cancelled", cancelReason: "ci_gone", goals: [] }).headline).toBe("This run was stopped");
});
