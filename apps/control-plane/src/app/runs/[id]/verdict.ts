import type { RunSummary } from "../../../runs/runs.ts";
import { notCheckedParts } from "../../../runs/coverage.ts";
import { UNCLAIMED_RUN_MINUTES } from "../../../runs/run-clock.ts";
import { NOTHING_TO_TEST, thinCoverage } from "../../../runs/status.ts";
import { plural, type View } from "./run-types.ts";

export interface Verdict {
  headline: string;
  lead: string | null;
}

const LONGEST_HEADLINE = 64;
const STOPPED_AT_LIMIT = "The run stopped at its spending limit, so not everything was tried.";

export const nameList = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const people = (names: string[]) => (names.length > 3 ? `${names.length} people` : nameList(names));
const sentences = (...parts: Array<string | false | null>) => parts.filter(Boolean).join(" ") || null;
const short = (text: string, otherwise: string): Verdict => {
  const plain = text.trim().replace(/\.$/, "");
  return plain.length <= LONGEST_HEADLINE && !/[.!?]\s/.test(plain) ? { headline: plain, lead: null } : { headline: otherwise, lead: text };
};

function reportsLine(view: View): string | null {
  const { confirmed, couldNotJudge, inconclusive, notJudged, friction, refuted, dismissed } = view.report;
  const all = [...confirmed, ...couldNotJudge, ...inconclusive, ...notJudged, ...friction, ...refuted, ...dismissed];
  if (all.length === 0) return null;
  const open = couldNotJudge.length + inconclusive.length + notJudged.length;
  const ruledOut = refuted.length + dismissed.length;
  const parts = [
    confirmed.length > 0 && `${confirmed.length} confirmed`,
    open > 0 && `${open} not settled`,
    friction.length > 0 && plural(friction.length, "rough edge", "rough edges"),
    ruledOut > 0 && `${ruledOut} ruled out`,
  ].filter((p): p is string => Boolean(p));
  const who = [...new Set(all.flatMap((f) => [f.personaName, ...f.sameReports.map((other) => other.personaName)]))];
  if (all.length === 1) return `${people(who)} reported 1 problem and it was ${confirmed.length ? "confirmed" : open ? "not settled" : friction.length ? "a rough edge" : "ruled out"}.`;
  return `${people(who)} reported ${all.length} problems: ${nameList(parts)}.`;
}

function working(run: RunSummary, view: View, product: string): string {
  if (run.jobs.some((j) => j.kind === "account_check" && (j.status === "queued" || j.status === "leased"))) return "Checking that the test accounts can sign in";
  const busy = view.personas.filter((p) => p.state === "exploring").map((p) => p.name);
  if (busy.length > 0) return `${busy.length > 2 ? `${busy.length} people` : nameList(busy)} ${busy.length === 1 ? "is" : "are"} using ${product}`;
  const [use, replay, judge] = view.stages;
  if (use?.state === "done" && (replay?.state === "active" || judge?.state === "active")) return "Trying the reports a second time";
  return `Your people are using ${product}`;
}

export function verdictOf(run: RunSummary, view: View, product: string): Verdict {
  const { status } = run;
  if (status === "queued") return { headline: "Waiting for a runner", lead: `Most runs start within a minute. If no runner picks this one up within ${UNCLAIMED_RUN_MINUTES} minutes, Trawler stops it and says so here.` };
  if (view.live) return { headline: working(run, view, product), lead: "You can close this page. The run keeps going, and the report will be here." };
  if (status === "cancelled" && run.cancelReason === "nothing_to_test") return { headline: "Nothing to test in the UI", lead: run.prPlan?.note ?? NOTHING_TO_TEST };

  const { confirmed } = view.report;
  const { coverage } = view;
  const reports = reportsLine(view);
  if (status === "failed" || status === "cancelled") {
    const nothingLearned = !reports && `This says nothing about defects in ${product}.`;
    const why = status === "failed" ? short(view.headline.replace(/^This run could not finish: (.)/, (_, first: string) => first.toUpperCase()), "This run could not finish") : short(view.headline, "This run was stopped");
    return { headline: why.headline, lead: sentences(why.lead === "This run could not finish." ? null : why.lead, reports, nothingLearned) };
  }

  const stopped = status === "stopped_budget" && STOPPED_AT_LIMIT;
  if (confirmed.length > 0) return { headline: `${plural(confirmed.length, "defect", "defects")} confirmed`, lead: sentences(stopped, reports, "Confirmed means a second AI agent followed the same steps, not knowing what was wrong, and saw it too.") };
  if (view.reported > 0) return { headline: "No defect was confirmed", lead: sentences(stopped, reports, view.report.refuted.length === view.reported ? "A second AI agent followed the same steps and did not see the defects." : "A second AI agent could not settle every report, so read what is left below.") };
  if (view.report.dismissed.some((f) => f.kind === "defect")) return { headline: "Every defect was marked not a bug", lead: sentences(stopped, reports) };
  if (coverage.total === 0 || coverage.checked === 0) return { headline: "No defects found", lead: sentences(stopped, reports, coverage.total > 0 && "Nobody got far enough to check a goal, so this run cannot say the product works.") };
  if (thinCoverage(coverage.checked, coverage.total)) return { headline: `Only ${coverage.checked} of ${plural(coverage.total, "goal was", "goals were")} checked`, lead: sentences(stopped, reports ?? "Nobody found a defect.", `Not checked: ${notCheckedParts(coverage).join(", ")}. So this run cannot say the change works.`) };
  if (coverage.reached === coverage.total) return { headline: coverage.total === 1 ? "The goal worked" : coverage.total === 2 ? "Both goals worked" : `All ${coverage.total} goals worked`, lead: sentences(stopped, reports ?? `Nobody found a defect in the ${coverage.total === 1 ? "one thing" : `${coverage.total} things`} this plan tries.`, "It says nothing about the parts nobody tried.") };
  return { headline: `${coverage.reached} of ${plural(coverage.total, "goal", "goals")} worked`, lead: sentences(stopped, reports ?? "Nobody reported a defect.", notCheckedParts(coverage).length > 0 && `Not checked: ${notCheckedParts(coverage).join(", ")}.`) };
}
