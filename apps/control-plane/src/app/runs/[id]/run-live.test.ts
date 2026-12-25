import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { runView } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";

vi.mock("./actions.ts", () => ({ cancelRunAction: async () => true, judgeAgainAction: async () => ({}), runAgainAction: async () => ({}), dismissFindingAction: async () => ({}), undoDismissalAction: async () => ({}) }));

const { RunLive, outcome, personLine } = await import("./run-live.tsx");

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
const band = (html: string) => html.match(/<p data-run-meta="true".*?<\/p>/)?.[0] ?? "";
const activity = (html: string) => html.slice(html.indexOf('id="run-details"'));
const rows = (html: string, title: string) => (html.match(new RegExp(`>${title} <span[^>]*>\\d+</span></h2>.*?</section>`))?.[0] ?? "").split("<li ").slice(1).map((row) => row.slice(row.indexOf(">") + 1));

test("a finished run names its result, when it ended, and the actions to run again", () => {
  const html = render(finished);
  const top = head(html);
  expect(top).toMatch(/<h1[^>]*>1 defect confirmed by replay\.<\/h1>/);
  expect(text(top)).toContain("app.acme.test · finished 2026-09-25 19:59 UTC");
  expect(top).toContain('href="/runs/new?project=project-1"');
  expect(head(render(summary({ ...finished, savedPlan: { id: "plan-9", name: "Plan 2" } })))).toContain('href="/runs/new?project=project-1&amp;plan=plan-9"');
  const fromPr = { number: 4, mode: "change" as const, note: null, version: 2, reused: false, createdByRun: null, goals: [] };
  expect(head(render(summary({ ...finished, savedPlan: { id: "pr-plan-1", name: "PR #4 v2" }, prPlan: fromPr })))).toContain('href="/runs/new?project=project-1"');
  expect(top).toContain(">Run again");
  expect(top).not.toContain("Stop run");
});

test("one line under the verdict gives the run state, goals, confirmed of reported, spend, product and time; findings open first and spend stays in Details", () => {
  const html = render(finished);
  expect(text(band(html))).toBe("Complete · 4 of 4 goals checked · 1 of 2 reported confirmed · $0.35 of $2.00 cap · app.acme.test · finished 2026-09-25 19:59 UTC");
  expect(html).toContain('id="run-findings" class="pt-6"');
  expect(html).toContain('id="run-timeline" hidden=""');
  expect(html).toContain('id="run-details" hidden=""');
  expect(text(activity(html))).toContain("Cost $0.35 of $2.00 cap Model deepseek/deepseek-v4.1-flash Started 2026-09-25 19:40 UTC Finished 2026-09-25 19:59 UTC Took 19 minutes");
  const priceless = text(activity(render(summary({ ...finished, tokenCap: 3_000_000, tokensUsed: 1_200_000 }))));
  expect(priceless).toContain("Cost 1.20M of 3.0M tokens · price unknown");
});

test("a run Trawler paid for says so next to its cost, live and finished", () => {
  expect(text(activity(render(summary({ ...finished, paidBy: "trawler", budgetUsd: 1 }))))).toContain("Cost $0.35 of $1.00 cap · paid by Trawler");
  expect(text(render(summary({ ...live, paidBy: "trawler", budgetUsd: 1 })))).toContain("Live cost $0.84 of $1.00 cap · paid by Trawler");
  expect(text(activity(render(summary({ ...finished, paidBy: "trawler", tokenCap: 3_000_000, tokensUsed: 1_200_000 }))))).toContain("Cost 1.20M of 3.0M tokens · price unknown · paid by Trawler");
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

test("a confirmed defect is a row with its severity, number, person, title and what happened, marked as replayed, that opens to its steps and the replay", () => {
  const [row] = rows(render(finished), "Confirmed");
  const [summaryPart, details] = row!.split("</summary>");
  expect(text(summaryPart!)).toBe("high severity Saving an invoice fails Ana A 500 page. ✓ Reproduced");
  expect(text(details!)).toContain("Steps Open Invoices. Save.");
  expect(text(details!)).toContain("What the replay saw: The same 500 page.");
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
  expect(text(row!)).toContain("Saving an invoice fails Ana, Lee Park");
  expect(text(row!)).toContain("Ana , while trying to: Get an account.");
  expect(text(row!)).toContain("Also reported by Lee Park, Ana again");
  expect(text(row!)).toContain("Lee Park , while trying to: Send an invoice. Reported as: Invoice will not save What they saw: o Steps Open Invoices. Press Save twice.");
  expect(row).toContain('href="/captures/11111111-1111-4111-8111-111111111111"');
  expect(text(band(html))).toContain("1 of 2 reported confirmed");
  expect(rows(html, "Confirmed")).toHaveLength(1);
  const [single] = rows(render(finished), "Confirmed");
  expect(single).not.toContain("Also reported by");
});

test("a refuted defect is ruled out, tagged Refuted, and carries no reproduced mark", () => {
  const [row] = rows(render(finished), "Ruled out");
  expect(text(row!.split("</summary>")[0]!)).toBe("low severity A typo on the button Lee Park Refuted It reads Sav.");
});

test("in Timeline, each person is listed with a mark, one line on how far they got, and every goal in view with its note", () => {
  const html = render(finished);
  const aside = text(html.slice(html.indexOf('id="run-timeline"')));
  expect(aside).toContain("Goals 1 of 2 people reached every goal. 4 of 4 goals checked: 3 reached, 1 failed on the product. A Ana Goal reached 2 of 2 goals Reached all 2 goals. ✓ Reached: Get an account. ✓ Reached: Send an invoice.");
  expect(aside).toContain("L Lee Park Goal not reached 1 of 2 goals The invoice form never saved. ✓ Reached: Get an account. ✕ Not reached: Send an invoice. · the product stopped them — The invoice form never saved.");
  expect(aside).not.toContain("Each goal");
});

test("a live run shows its cost against the cap, the four stages, each person and what they are on, and Stop run, with a summary of results so far", () => {
  const html = render(live);
  expect(text(head(html))).toContain("app.acme.test · started 2026-09-25 19:40 UTC");
  expect(text(html)).toContain("Live cost $0.84 of $2.00 cap");
  expect(text(html)).toContain("Use : In progress Replay : Waiting Judge : Waiting Report : Waiting");
  expect(text(html)).toContain("Right now A Ana Goal reached 2 of 2 goals Reached all 2 goals.");
  expect(text(html)).toContain("L Lee Park Exploring 0 of 2 goals Working on: Get an account.");
  expect(text(html)).toContain("Safe to leave. The run keeps going in the background.");
  expect(html).toMatch(/<button type="button"[^>]*>Stop run<\/button>/);
  expect(html).not.toContain("Run again");
  expect(text(band(html))).toBe("Live · 2 of 4 goals checked · app.acme.test · started 2026-09-25 19:40 UTC");
  expect(html).toContain('id="run-timeline" class="pt-6"');
  expect(html).toContain('id="run-findings" hidden=""');
  expect(text(html)).toContain("Confirmed 0 Nothing confirmed yet.");
});

test("each person's line says how far they got, in every state", () => {
  const view = runView(summary({
    status: "succeeded",
    personas: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }, { id: "d", name: "D" }, { id: "e", name: "E" }],
    jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "succeeded", { persona_key: "b" }), job("role_session", "failed", { persona_key: "c", error: "the browser crashed" }), job("role_session", "succeeded", { persona_key: "e" }), job("role_session", "cancelled", { persona_key: "e" })],
    goals: [{ personaKey: "a", goal: "g1", status: "reached", note: "" }, { personaKey: "b", goal: "g2", status: "failed", note: "" }],
  }));
  expect(view.personas.map(personLine)).toEqual(["Reached 1 of 2 goals.", "Did not reach: Send an invoice.", "Could not finish: the browser crashed", "Stopped before their turn.", "Stopped before the end."]);
  expect(outcome(view)).toEqual({ people: "0 of 5 people reached every goal.", goals: "1 of 10 goals checked: 1 reached. Not checked: 1 failed with no cause given, 8 not finished." });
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
  expect(outcome(view).goals).toBe("2 of 4 goals checked: 1 reached, 1 failed on the product. Not checked: 1 because the setup lacked what it needed, 1 because a person could not find the way.");
  const html = render(summary({ ...finished, personas: [{ id: "a", name: "A" }, { id: "b", name: "B" }], goalTexts: view.personas.flatMap((p) => p.goals.map((g) => ({ id: g.id, instruction: g.goal, personaId: p.id }))), jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "succeeded", { persona_key: "b" })], goals: view.personas.flatMap((p) => p.goals.flatMap((g) => (g.status ? [{ personaKey: p.id, goal: g.id, status: g.status, note: g.note, ...(g.blockedBy ? { blockedBy: g.blockedBy } : {}) }] : []))), findings: [] }));
  expect(text(html)).toContain("Send an invoice. · the product stopped them — Save gives a 500.");
  expect(text(html)).toContain("Open the setup screen. · they could not find the way — No link leads there.");
  expect(text(html)).toContain("Read the invitation mail. · the setup lacked what it needed — No mail inbox here.");
  expect(text(band(html))).toContain("2 of 4 goals checked");
});

test("a person's line also covers waiting, failing without a reason, a single goal, and a failed goal the plan no longer has", () => {
  const one = [{ id: "g1", instruction: "Get an account." }];
  const waiting = runView(summary({ status: "running", finishedAt: null, goalTexts: one, personas: [{ id: "a", name: "A" }], jobs: [job("role_session", "queued", { persona_key: "a" })] }));
  expect(waiting.personas.map(personLine)).toEqual(["Waiting for their turn."]);
  const ended = runView(summary({
    goalTexts: one, personas: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }],
    jobs: [job("role_session", "succeeded", { persona_key: "a" }), job("role_session", "failed", { persona_key: "b" }), job("role_session", "succeeded", { persona_key: "c" })],
    goals: [{ personaKey: "a", goal: "g1", status: "reached", note: "" }, { personaKey: "c", goal: "gone", status: "failed", note: "" }],
  }));
  expect(ended.personas.map(personLine)).toEqual(["Reached the goal.", "Could not finish.", "Did not reach a goal."]);
});

test("Run again and Start run belong to every run that has ended, and to none that is still going", () => {
  for (const status of ["succeeded", "stopped_budget", "failed", "cancelled"]) {
    const top = head(render(summary({ ...finished, status })));
    expect(top).toContain(">Run again<");
    expect(top).toContain(">Start run</a>");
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
  expect(text(band(html))).toContain("1 of 5 reported confirmed");
  expect(rows(html, "Ruled out")).toHaveLength(1);
  const [unjudged] = rows(html, "Unverified");
  expect(text(unjudged!.split("</summary>")[0]!)).toBe("high severity Export is empty Ana Could not be judged Failed: the judge timed out");
  expect(rows(html, "Unverified").map((row) => text(row.split("</summary>")[0]!).split(" 01 ")[0])).toHaveLength(3);
  expect(unjudged).toMatch(/<button type="button"[^>]*>Judge again<\/button>/);
});

test("while a run is live, the latest things that happened are listed under the people", () => {
  const html = render(summary({
    ...live,
    activity: [
      { id: "2", at: new Date(), personaKey: "lee", kind: "role_session", text: "Opened the invoices page" },
      { id: "1", at: new Date(), personaKey: null, kind: "judge", text: "Confirmed: Saving an invoice fails" },
    ] as RunSummary["activity"],
  }));
  expect(text(html)).toContain("Latest activity Lee Park: Opened the invoices page Judge: Confirmed: Saving an invoice fails");
  expect(html.indexOf("Working on: Get an account.")).toBeLessThan(html.indexOf(">Latest activity</h2>"));
});

test("the actions stay together and move under the text until the page is wide, a finding's line is cut at two lines, and an opened finding wraps long words", () => {
  const html = render(finished);
  expect(head(html)).toContain('class="flex shrink-0 flex-wrap gap-2"');
  expect(head(html)).toContain(">Start run</a>");
  expect(head(html)).toContain(">Run again");
  const [row] = rows(html, "Confirmed");
  expect(row).toMatch(/<span class="mt-1 line-clamp-2 [^"]*\bgroup-open:hidden\b[^"]*">A 500 page\.<\/span>/);
  expect(row!.match(/<span class="mt-1 line-clamp-2[^"]*"/)?.[0]).not.toMatch(/\bblock\b/);
  expect(row).toMatch(/<div class="[^"]*\bwrap-anywhere\b[^"]*">/);
  expect(text(row!.split("</summary>")[1]!)).toMatch(/^Copy as issue (?:Not a bug )?While trying to: /);
});

test("a confirmed defect's card shows both screenshots after its steps, and a card without any shows none", () => {
  const html = render(summary({
    findings: [
      finding("ana:f1", "ana", { title: "Save fails", reproduction: ["Open /", "Click Save"], verdict: "confirmed", replay: { completed: true, observed: "Internal Server Error", blockedAt: null }, screenshots: { reported: "11111111-1111-4111-8111-111111111111", replayed: "22222222-2222-4222-8222-222222222222" } }),
      finding("ana:f2", "ana", { title: "Load fails", verdict: "confirmed" }),
    ],
  }));
  const [saved, loaded] = rows(html, "Confirmed");
  expect(saved).toMatch(/Click Save<\/li><\/ol><\/div><div class="@container [^"]*"><div class="grid gap-3 @xl:grid-cols-2">/);
  expect(saved).toContain('src="/api/artifacts/11111111-1111-4111-8111-111111111111"');
  expect(saved).toContain('src="/api/artifacts/22222222-2222-4222-8222-222222222222"');
  expect(loaded).toContain("Load fails");
  expect(loaded).not.toContain("<figure");
});

test("while a run is live the active stage and the person exploring visibly move, only for those who allow motion, and nothing moves once it ends", () => {
  const html = render(live);
  const moving = html.match(/class="[^"]*animate-(spin|ping|pulse)[^"]*"/g) ?? [];
  expect(moving).toHaveLength(2);
  expect(moving.every((c) => /motion-safe:animate-/.test(c))).toBe(true);
  expect(render({ ...live, status: "succeeded", finishedAt: new Date("2026-09-25T20:00:00Z") })).not.toMatch(/animate-(spin|ping|pulse)/);
});

test("a person on standby shows as on standby while their job is leased, and not once it completes", () => {
  const standing = job("role_session", "leased", { persona_key: "ana", on_standby: true });
  const goals = live.goals;
  const onStandby = render({ ...live, jobs: [standing, job("role_session", "leased", { persona_key: "lee" })], goals, activity: [{ id: "1", at: new Date(), personaKey: "ana", kind: "role_session", text: "Is on standby for the others" }] });
  expect(text(onStandby)).toMatch(/Ana On standby \d+ of 2 goals Goals done; on standby for the others\./);
  expect(text(onStandby)).toContain("Ana: Is on standby for the others");
  const after = render({ ...live, jobs: [{ ...standing, status: "succeeded", on_standby: false }, job("role_session", "leased", { persona_key: "lee" })], goals });
  expect(text(after)).not.toContain("On standby");
});

test("a defect whose replay failed is not judged, its row gives the reason, and the opened row keeps the whole of it", () => {
  const error = `the browser failed 3 times in a row; last error: ${"x".repeat(300)}`;
  const html = render(summary({ ...finished, jobs: [...finished.jobs, job("replay", "failed", { finding_key: "x:d1", error })], findings: [finding("x:d1", "ana", { title: "Export is empty" })] }));
  const [row] = rows(html, "Unverified");
  expect(text(row!.split("</summary>")[0]!)).toBe(`high severity Export is empty Ana Not judged The replay failed: ${error}`);
  expect(text(row!.split("</summary>")[1]!)).toContain(`Why it was not judged: The replay failed: ${error}`);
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
  expect(first).toContain("In Ana's words “I saved it twice and still have nothing.”");
  expect(second).toContain("An old finding");
  expect(second).not.toContain("Page:");
  expect(second).not.toContain("words");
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
  expect(row).toContain("In Lee Park's words: “Nothing happened when I saved.”");
});

test("a confirmed defect a person filed as friction says so, and a defect they filed as one does not", () => {
  const run = summary({ ...finished, findings: [
    finding("ana:f1", "ana", { title: "Balance has no history", verdict: "confirmed", filedAs: "friction", replay: { completed: true, observed: "No transactions found", blockedAt: null } }),
    finding("lee:f2", "lee", { title: "Saving an invoice fails", verdict: "confirmed", filedAs: null, replay: { completed: true, observed: "A 500 page.", blockedAt: null } }),
    finding("lee:f3", "lee", { kind: "friction", title: "Confirmation shows no balances", verdict: "refuted", filedAs: "friction", severity: "low" }),
  ] });
  const said = text(render(run)).match(/filed this as friction on a goal they did not reach, so Trawler replayed it too/g);
  expect(text(render(run))).toContain("Ana filed this as friction on a goal they did not reach, so Trawler replayed it too.");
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
  expect(captcha).toContain("A captcha stopped a replay reCAPTCHA guards a form at /join . Trawler's browser does not load captchas, so a replay that sent the form could not check its report, and that report is not confirmed.");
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
  const all = ["Confirmed", "Unverified", "Rough edges", "Ruled out"].flatMap((group) => rows(html, group).map((row) => [group, row] as const));
  expect(all).toHaveLength(6);
  for (const [group, row] of all) expect(row.split("</summary>")[1], group).toMatch(/^<div class="[^"]*"><div class="flex flex-wrap items-start gap-3"><div class="flex flex-col gap-2">.*?>Copy as issue<\/button>.*?<div class="min-w-0 has-\[form\]:basis-full"><button type="button"[^>]*>Not a bug<\/button><\/div><\/div>/);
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
  expect(head(html)).toMatch(/<h1[^>]*>1 defect confirmed by replay\.<\/h1>/);
  expect(text(band(html))).toContain("1 of 1 reported confirmed");
  expect(rows(html, "Confirmed").map((row) => text(row.split("</summary>")[0]!))).toEqual(["high severity Export is empty Ana o ✓ Reproduced"]);
  expect(html).not.toMatch(/>Rough edges </);
  const [first, second] = rows(html, "Ruled out");
  expect(text(first!.split("</summary>")[0]!)).toBe("high severity Saving an invoice fails Ana, Lee Park Not a bug o");
  expect(text(first!.split("</details>")[1]!)).toBe("Not a bug, because: Saving twice is on purpose. Marked by ana@acme.test on 2026-10-02 10:00 UTC . Undo : Saving an invoice fails");
  expect(first).not.toContain(">Not a bug</button>");
  expect(text(second!.split("</details>")[1]!)).toContain("Marked by a former member on");
  expect(html).toMatch(/>Ruled out <span[^>]*>2<\/span><\/h2><p[^>]*>The replay did not see the problem, or your team marked it not a bug\. Later runs of this project are told, with the reason\.<\/p>/);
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
  const [row] = rows(html, "Unverified");
  expect(text(row!.split("</summary>")[0]!)).toBe("high severity Balance has no history Ana Could not be judged Failed: No output generated.");
  expect(row).toContain("Ana filed this as friction on a goal they did not reach, so Trawler replayed it too.");
  expect(row).toMatch(/<button type="button"[^>]*>Judge again<\/button>/);
  expect(rows(html, "Rough edges").map((r) => text(r.split("</summary>")[0]!))).toEqual(["high severity Menu is hard to find Lee Park o"]);
  expect(text(band(html))).toContain("1 of 1 reported confirmed");
});

test("an account the beta list will refuse is told so in place of Run again and Judge again, and Start run stays", () => {
  const message = "Hosted runs are in private beta. Write to contact@usetrawler.com to get access.";
  const run = summary({ ...finished, jobs: [...finished.jobs, job("judge", "failed", { finding_key: "x:d4", error: "the judge timed out" })], findings: [...finished.findings, finding("x:d4", "ana", { title: "Export is empty" })] });
  const html = renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run, view: runView(run) })), closedBeta: message }));
  expect(html).not.toMatch(/>Run again/);
  expect(html).toContain(">Start run</a>");
  expect(html).toContain(`<p class="mt-3 max-w-md self-end border-l-2 border-warn pl-3 text-sm max-wide:self-start">${message}</p>`);
  const [unjudged] = rows(html, "Unverified");
  expect(unjudged).not.toContain(">Judge again</button>");
  expect(unjudged).toContain(`<p class="text-sm text-muted">${message}</p>`);
  expect(render(run)).toMatch(/>Run again/);

  const liveRun = summary({ ...live, findings: finished.findings });
  expect(renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run: liveRun, view: runView(liveRun) })), closedBeta: message }))).not.toContain(message);
  const judging = summary({ ...finished, jobs: [...finished.jobs, job("judge", "queued", { finding_key: "x:d4", requested: true })], findings: [...finished.findings, finding("x:d4", "ana", { title: "Export is empty" })] });
  const [beingJudged] = rows(renderToStaticMarkup(createElement(RunLive, { initial: JSON.parse(JSON.stringify({ run: judging, view: runView(judging) })), closedBeta: message })), "Unverified");
  expect(beingJudged).toContain("Judging again…");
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
  expect(text(activity(html))).toContain("acme/shop · bp-948/free-member-cap · a1b2c3d");
  expect(activity(html)).toContain('href="https://github.com/acme/shop/pull/593"');
  expect(top).not.toContain("PR #593");
});

test("the pull request subject links only to web addresses and is absent for other runs", () => {
  const unsafe = activity(render(summary({ ...finished, pullRequest: { number: 5, title: "t", url: "javascript:alert(1)", repository: null, branch: null, commit: null } })));
  expect(text(unsafe)).toContain("PR #5 · t");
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
  expect(head(render(stopped))).toMatch(/<h1[^>]*>Stopped by Claude Code for Lee Park over MCP\.<\/h1>/);
});

test("a run skipped because nothing in the change shows in the UI says so in a short headline, with no empty tabs, and opens on its details", () => {
  const prPlan = { number: 13, mode: "change" as const, note: "Nothing in this change can be tested through the product's UI.", version: null, reused: false, createdByRun: null, goals: [] };
  const html = render(summary({ status: "cancelled", cancelReason: "nothing_to_test", prPlan, pullRequest: { number: 13, title: "chore: store amounts as grosze", url: null, repository: "acme/app", branch: null, commit: null } as RunSummary["pullRequest"] }));
  expect(head(html)).toMatch(/<h1[^>]*>Nothing to test in the UI\.<\/h1>/);
  expect(text(head(html))).toContain("Nothing in this change can be tested through the product's UI.");
  expect(html).not.toContain('id="pr-plan"');
  expect(html).toMatch(/<nav aria-label="Run report" hidden=""/);
  expect(html).toContain('id="run-findings" hidden=""');
  expect(html).toContain('id="run-timeline" hidden=""');
  expect(html).toMatch(/id="run-details" class="pt-8"/);
  expect(text(activity(html))).toContain("Pull request PR #13 · chore: store amounts as grosze");
});

test("the details list the cost, models, times, who started the run and how long it took", () => {
  const html = text(activity(render(summary({ ...finished, judgeModel: "anthropic/claude-sonnet-5.5", execution: "own" }))));
  expect(html).toContain("Cost $0.35 of $2.00 cap Model deepseek/deepseek-v4.1-flash Judge model anthropic/claude-sonnet-5.5 Started 2026-09-25 19:40 UTC Finished 2026-09-25 19:59 UTC Took 19 minutes Started by Your CI job");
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

test("a finding carries the number its mark has on the timeline, counted across the whole run, and none without a mark", () => {
  const mark = (id: string, findingKey: string) => ({ id, at: new Date("2026-09-25T19:45:00Z"), jobId: "j", jobKind: "role_session", personaKey: "ana", kind: "finding", findingKind: "defect", title: findingKey, findingKey }) as RunSummary["marks"][number];
  const html = render(summary({ ...finished, marks: [mark("1", "lee:f2"), mark("2", "ana:f1")] }));
  expect(text(rows(html, "Confirmed")[0]!.split("</summary>")[0]!)).toContain("2 Finding 2 on the timeline, by Ana");
  expect(text(rows(html, "Ruled out")[0]!.split("</summary>")[0]!)).toContain("1 Finding 1 on the timeline, by Lee Park");
  expect(text(rows(render(finished), "Confirmed")[0]!)).not.toContain("on the timeline");
});

test("a finished run without a single report shows what each person checked instead of an empty list", () => {
  const findings = (html: string) => html.slice(html.indexOf('id="run-findings"'), html.indexOf('id="run-timeline"'));
  const calm = summary({ ...finished, findings: [], goals: [
    { personaKey: "ana", goal: "g1", status: "reached", note: "Signed up as ana-1 and landed on Invoices." },
    { personaKey: "lee", goal: "g2", status: "failed", note: "No Send button.", blockedBy: "product" },
  ] });
  const shown = text(findings(render(calm)));
  expect(shown).toContain("What was checked Nobody reported a defect.");
  expect(shown).toContain("Get an account. — Signed up as ana-1 and landed on Invoices.");
  expect(shown).toContain("— No Send button.");
  expect(shown).toContain("What Ana did");
  expect(shown).not.toContain("No defect was confirmed.");
  expect(text(findings(render(finished)))).not.toContain("What was checked");
  expect(text(findings(render(live)))).toContain("Nothing confirmed yet.");
});

test("the judge's lane counts the confirmed defects the page head counts, without the ones marked not a bug", () => {
  const verdict = (id: string, findingKey: string) => ({ id, at: new Date("2026-09-25T19:50:00Z"), jobId: "j", jobKind: "judge", personaKey: null, kind: "verdict", findingKey, verdict: "confirmed" }) as RunSummary["marks"][number];
  const dismissal = { reason: "It is meant to work so.", userId: "u1", at: new Date("2026-09-25T20:00:00Z"), by: "Ana Lopez", matched: null };
  const html = render(summary({
    ...finished,
    jobs: finished.jobs.map((j) => ({ ...j, started_at: new Date("2026-09-25T19:41:00Z"), finished_at: new Date("2026-09-25T19:49:00Z") })),
    findings: [...finished.findings, finding("ana:f3", "ana", { title: "The total includes tax", verdict: "confirmed", dismissal })],
    marks: [verdict("1", "ana:f1"), verdict("2", "ana:f3")],
  }));
  expect(text(band(html))).toContain("1 of 2 reported confirmed");
  expect(text(html)).toContain("J Judge 1 confirmed");
});

test("a failed run without a report says why it failed instead of that nobody reported a defect", () => {
  const failedWith = (...errors: Array<string | null>) => text(render(summary({ status: "failed", jobs: errors.map((error, i) => job("role_session", "failed", { persona_key: ["ana", "lee"][i], error })) })));
  const shown = failedWith("the product's address did not answer: 502 Bad Gateway", "the runner stopped answering");
  expect(shown).toContain("What was checked The run failed: the product's address did not answer: 502 Bad Gateway. Open a person");
  expect(shown).not.toContain("Nobody reported a defect");
  expect(failedWith(null, "the browser failed 3 times in a row; last error: page crashed.\nCall log:\n- waiting")).toContain("The run failed: the browser failed 3 times in a row; last error: page crashed. Open a person");
  expect(failedWith(null)).toContain("The run failed: no reason was recorded. Open a person");
});
