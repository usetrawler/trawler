import type { RunResult } from "@usetrawler/protocol";
import { checkedLine, type Coverage } from "./coverage.ts";
import { runView } from "./report.ts";
import type { RunSummary } from "./runs.ts";
import { NOT_VISIBLE_HERE, NOTHING_TO_TEST, runPath, thinCoverage } from "./status.ts";

export const COMMENT_MARKER = "<!-- trawler-ci -->";

type CommentInput = Omit<RunResult, "commentMarkdown"> & { peopleFailed?: number };

const plain = (text: string) => text.replace(/\s*\n\s*/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").trim();
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const checkedOf = (r: CommentInput) => r.coverage?.checked ?? r.goalsReached;

const SHORT_CAUSE: Record<Coverage["unchecked"][number]["cause"], string> = { setup: "the setup lacked what it needed", person: "a person could not find the way", unknown: "failed with no cause given", other: "not finished" };

function goalsLine(r: CommentInput): string {
  const goals = r.goalsTotal === 1 ? "goal" : "goals";
  const people = count(r.people, "person", "people");
  const c = r.coverage;
  if (!c) return `${people} used the product and reached ${r.goalsReached} of ${r.goalsTotal} ${goals}.`;
  return `${people} used the product. ${checkedLine(c, r.goalsTotal, (n) => `${n} ${n === 1 ? "goal" : "goals"}`)}`;
}

function headline(r: CommentInput): string {
  if (!r.finished) return "Trawler is still testing this change";
  if (r.cancelReason === "superseded") return "Trawler stopped this run because a newer push started another";
  if (r.status === "failed" || r.status === "cancelled") return "Trawler could not finish testing this change";
  if (r.defects.confirmed === 0 && (r.peopleFailed ?? 0) > 0) return "Trawler could not finish testing this change";
  if (r.status === "stopped_budget") return "Trawler ran out of its budget before it finished testing this change";
  if (r.defects.confirmed === 0 && (r.unverified ?? 0) > 0) return `Trawler: ${count(r.unverified!, "report")} not verified before the run ended`;
  if (r.defects.confirmed > 0) return `Trawler: ${count(r.defects.confirmed, "defect")} confirmed`;
  if (r.leadFallback) return "Trawler could not plan for this change, so it ran the project's plan instead";
  if (r.coverage && r.goalsTotal > 0 && r.coverage.checked === 0 && r.coverage.notChecked.setup + r.coverage.notChecked.person > 0) return "Trawler could not reach this change";
  if (thinCoverage(checkedOf(r), r.goalsTotal)) return "Trawler could check only part of this change";
  return "Trawler found no confirmed defects";
}

function budgetLine(r: CommentInput): string {
  const unverified = r.unverified ?? 0;
  const confirmed = r.defects.confirmed > 0 ? ` ${count(r.defects.confirmed, "defect")} confirmed so far.` : "";
  const left = unverified > 0 ? ` ${count(unverified, "reported defect")} ${unverified === 1 ? "was" : "were"} not checked by a second try, so ${unverified === 1 ? "it is" : "they are"} not confirmed.` : "";
  return `The run stopped at its spending limit, so this is not a clean result.${confirmed}${left} Raise the limit or run again to finish.`;
}

function defectBlock(d: RunResult["confirmed"][number]): string {
  const where = d.page ? ` on \`${d.page.replace(/`/g, "'")}\`` : "";
  const steps = d.steps.map((s, i) => `${i + 1}. ${plain(s)}`).join("\n");
  return [
    `#### ${plain(d.title)}${where}`,
    `Found by ${plain(d.person)} (${d.severity} severity). ${plain(d.observed)}`,
    `<details>\n<summary>Steps to reproduce</summary>\n\n${steps}\n\n</details>`,
  ].join("\n\n");
}

const SHOWN_UNREACHED = 5;

function unreachedBlock(r: CommentInput): string {
  const lead = `Most goals were not ${r.coverage ? "checked" : "reached"}, so ${r.defects.confirmed === 0 ? "finding no defect is not proof that the change works" : "other defects may be missing"}.`;
  const goals = r.coverage ? r.coverage.unchecked.map((g) => `${g.goal} (${SHORT_CAUSE[g.cause]})`) : (r.unreachedGoals ?? []);
  if (goals.length === 0) return lead;
  const more = goals.length > SHOWN_UNREACHED ? [`- and ${goals.length - SHOWN_UNREACHED} more, in the report`] : [];
  return [`${lead} Not checked:`, ...goals.slice(0, SHOWN_UNREACHED).map((g) => `- ${plain(g)}`), ...more].join("\n");
}

export function renderComment(r: CommentInput): string {
  if (r.skipped) {
    const hidden = r.skipNote?.startsWith(NOT_VISIBLE_HERE) ? r.skipNote.slice(NOT_VISIBLE_HERE.length).trim() : null;
    return [COMMENT_MARKER, `### ${hidden === null ? NOTHING_TO_TEST : NOT_VISIBLE_HERE}`, ...(hidden ? [plain(hidden)] : []), `[Full report](${r.reportUrl})`].join("\n\n");
  }
  const sections = [COMMENT_MARKER, `### ${headline(r)}`];
  if (r.leadFallback) sections.push(`${plain(r.leadFallback)} None of its goals was aimed at this change, so finding no defect is not proof that the change works.`);
  if (r.finished && r.status === "stopped_budget") sections.push(budgetLine(r));
  if (r.finished && r.confirmed.length > 0) sections.push(r.confirmed.map(defectBlock).join("\n\n"));
  if (r.finished && r.defects.confirmed === 0) {
    const others = [r.defects.refuted > 0 ? `${count(r.defects.refuted, "report")} ruled out by a second try` : "", r.defects.inconclusive > 0 ? `${r.defects.inconclusive} not settled` : ""].filter(Boolean);
    if (others.length > 0) sections.push(`Also reported: ${others.join(", ")}.`);
  }
  if (r.finished && (r.peopleFailed ?? 0) > 0) sections.push(`${count(r.peopleFailed!, "person", "people")} could not finish, for example because the model provider refused the key. See the report.`);
  if (r.finished && r.status !== "stopped_budget" && (r.unverified ?? 0) > 0) sections.push(`${count(r.unverified!, "reported defect")} could not be checked by a second try before the run ended, for example because its spending limit ran out. They are not confirmed; see the report.`);
  if (r.finished) sections.push(`${goalsLine(r)} Cost $${r.costUsd.toFixed(2)}.`);
  if (r.finished && thinCoverage(checkedOf(r), r.goalsTotal)) sections.push(unreachedBlock(r));
  sections.push(`[Full report](${r.reportUrl})`);
  return sections.join("\n\n");
}

export function runResultOf(s: RunSummary, baseUrl: string): RunResult {
  const view = runView(s);
  const skipped = s.cancelReason === "nothing_to_test";
  const result: CommentInput = {
    id: s.id,
    number: s.number,
    status: s.status as RunResult["status"],
    finished: !view.live,
    reportUrl: `${baseUrl.replace(/\/+$/, "")}${runPath(s.number)}`,
    people: skipped ? 0 : s.personas.length,
    goalsReached: view.goalsReached,
    goalsTotal: skipped ? 0 : view.goalsTotal,
    unreachedGoals: skipped ? [] : view.unreachedGoals,
    ...(skipped ? {} : { coverage: { checked: view.coverage.checked, reached: view.coverage.reached, failedOnProduct: view.coverage.failedOnProduct, notChecked: view.coverage.notChecked, unchecked: view.coverage.unchecked } }),
    defects: { confirmed: view.report.confirmed.length, refuted: view.report.refuted.length, inconclusive: view.report.inconclusive.length },
    confirmed: view.report.confirmed.map((f) => ({
      title: f.title,
      page: f.page,
      severity: f.severity,
      person: [...new Set([f.personaName, ...f.sameReports.map((o) => o.personaName)])].join(", "),
      observed: f.observed,
      steps: f.reproduction,
    })),
    costUsd: s.costUsd,
    unverified: view.report.couldNotJudge.length + view.report.notJudged.length,
    ...(s.cancelReason ? { cancelReason: s.cancelReason } : {}),
    ...(skipped ? { skipped: true } : {}),
    ...(skipped && s.prPlan?.note ? { skipNote: s.prPlan.note } : {}),
    ...(s.prPlan?.leadFailed && s.prPlan.note ? { leadFallback: s.prPlan.note } : {}),
  };
  return { ...result, commentMarkdown: renderComment({ ...result, peopleFailed: view.personas.filter((p) => p.state === "failed").length }) };
}
