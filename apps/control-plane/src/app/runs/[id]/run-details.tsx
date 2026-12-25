"use client";
import { Fragment } from "react";
import type { RunSummary } from "../../../runs/runs.ts";
import { webLink } from "../../../lib/web-link.ts";
import { runStatusLabel, runStatusTone } from "../../../runs/status.ts";
import { LocalTime } from "../../../components/local-time.tsx";
import { viaClient } from "../../../runs/via.ts";
import { type View, usd, plural, prLabel } from "./run-types.ts";

function PullRequestSubject({ pr }: { pr: NonNullable<RunSummary["pullRequest"]> }) {
  const label = `${pr.number ? `PR #${pr.number}` : "Pull request"}${pr.title ? ` · ${pr.title}` : ""}`;
  const href = webLink(pr.url);
  const where = [pr.repository, pr.branch, pr.commit?.slice(0, 7)].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-0.5">
      <p className="break-words">
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-muted">{label}<span aria-hidden> ↗</span><span className="sr-only"> (opens in a new tab)</span></a> : label}
      </p>
      {where && <p className="font-mono text-sm break-words text-muted">{where}</p>}
    </div>
  );
}

function spentLine(run: RunSummary): string {
  const payer = run.paidBy === "trawler" ? ", paid by Trawler" : "";
  if (run.tokenCap) return `${(run.tokensUsed / 1_000_000).toFixed(2)}M of ${(run.tokenCap / 1_000_000).toFixed(1)}M tokens${payer}`;
  return `${usd(run.costUsd)} of ${usd(run.budgetUsd)} cap${payer}`;
}

export function RunMeta({ run, view, host, when }: { run: RunSummary; view: View; host: string; when: Date }) {
  const status = run.cancelReason === "nothing_to_test" ? "skipped" : run.status;
  const hasGoals = view.goalsTotal > 0 && (view.live || status === "succeeded" || run.goals.length > 0);
  const confirmed = view.report.confirmed.length;
  const checked = view.live || status === "succeeded" || confirmed > 0;
  const parts = [
    hasGoals && `${view.coverage.reached} of ${plural(view.coverage.total, "goal", "goals")} worked`,
    checked && view.reported > 0 && `${confirmed} of ${view.reported} reported ${view.live ? "confirmed so far" : "confirmed"}`,
    !view.live && spentLine(run),
    host,
  ].filter(Boolean);
  return (
    <p data-run-meta className="mt-2 text-sm break-words text-muted">
      <strong className={`font-medium ${status === "succeeded" ? "text-ink" : runStatusTone(status)}`}>{runStatusLabel(status)}</strong>
      {parts.map((part) => <span key={String(part)}> · {part}</span>)}
      <span> · {view.live || !run.finishedAt ? "started" : "finished"} <LocalTime iso={when.toISOString()} /></span>
    </p>
  );
}

const STARTED_BY: Record<RunSummary["origin"], string> = { app: "A member of this workspace, in the app", api: "An API token", mcp: "An assistant, over MCP" };

function took(from: string | Date, to: string | Date): string | null {
  const minutes = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 1) return "Under a minute";
  if (minutes < 60) return plural(minutes, "minute", "minutes");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${plural(hours, "hour", "hours")} ${plural(rest, "minute", "minutes")}` : plural(hours, "hour", "hours");
}

function costLine(run: RunSummary): string {
  const payer = run.paidBy === "trawler" ? " · paid by Trawler" : "";
  if (run.tokenCap) return `${(run.tokensUsed / 1_000_000).toFixed(2)}M of ${(run.tokenCap / 1_000_000).toFixed(1)}M tokens · price unknown${payer}`;
  return `${usd(run.costUsd)} of ${usd(run.budgetUsd)} cap${payer}`;
}

export function RunDetails({ run, live, startedBy = null }: { run: RunSummary; live: boolean; startedBy?: string | null }) {
  const started = run.startedAt ?? run.createdAt;
  const duration = run.startedAt && run.finishedAt ? took(run.startedAt, run.finishedAt) : null;
  const rows: Array<[string, React.ReactNode]> = [
    ["Cost", costLine(run)],
    ["Model", <span key="model" className="font-mono text-sm">{run.agentModel}</span>],
    ...(run.judgeModel && run.judgeModel !== run.agentModel ? [["Judge model", <span key="judge" className="font-mono text-sm">{run.judgeModel}</span>] as [string, React.ReactNode]] : []),
    [run.startedAt ? "Started" : "Created", <LocalTime key="started" iso={new Date(started).toISOString()} />],
  ];
  if (run.finishedAt) rows.push(["Finished", <LocalTime key="finished" iso={new Date(run.finishedAt).toISOString()} />]);
  if (duration) rows.push(["Took", duration]);
  rows.push(["Started by", run.startedVia ? <>{viaClient(run.startedVia)} for {run.startedVia.person}, over MCP</> : run.execution === "own" ? "Your CI job" : run.origin === "app" && startedBy ? `${startedBy}, in the app` : STARTED_BY[run.origin]]);
  if (run.pullRequest) rows.push(["Pull request", <PullRequestSubject key="pr" pr={run.pullRequest} />]);
  if (run.prPlan && run.prPlan.goals.length > 0) rows.push(["Pull request plan", <a key="checked" href="#pr-plan" className="underline underline-offset-4">{run.prPlan.goals.length} {run.prPlan.goals.length === 1 ? "goal" : "goals"} Trawler wrote for {prLabel(run.prPlan.number)}</a>]);
  if (run.providedAccounts.length > 0) rows.push(["Accounts", `${run.providedAccounts.join(", ")} ${run.providedAccounts.length === 1 ? "signs" : "sign"} in with ${run.providedAccounts.length === 1 ? "an account" : "accounts"} provided by the CI job.`]);
  if (run.prPlan?.signUps?.length) rows.push(["Sign-up", <span key="signup" title={run.prPlan.accountReason}>This pull request touches how people get accounts, so {run.prPlan.signUps.join(", ")} {run.prPlan.signUps.length === 1 ? "goes" : "go"} through the real sign-up instead of using the CI account.</span>]);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <dl className="grid grid-cols-1 border-t border-line sm:grid-cols-[10rem_minmax(0,1fr)]">
        {rows.map(([name, value]) => (
          <Fragment key={name}>
            <dt className="pt-3 text-sm text-muted sm:border-b sm:border-line sm:py-3">{name}</dt>
            <dd className="border-b border-line pb-3 wrap-anywhere sm:py-3">{value}</dd>
          </Fragment>
        ))}
      </dl>
      {live && <p className="text-sm text-muted">Cost and duration are final when the run ends.</p>}
      {!live && run.execution === "own" && <p className="text-sm text-muted">This run came from CI. Start it again from there.</p>}
    </div>
  );
}

function spentOf(run: RunSummary, live: boolean) {
  const payer = run.paidBy === "trawler" ? " · paid by Trawler" : "";
  if (run.tokenCap) {
    const cap = `${(run.tokenCap / 1_000_000).toFixed(1)}M`;
    return { title: live ? "Tokens so far" : "Tokens", value: `${(run.tokensUsed / 1_000_000).toFixed(2)}M`, of: `${live ? `of ${cap} cap` : `cap was ${cap}`} · price unknown${payer}`, share: Math.min(100, (run.tokensUsed / run.tokenCap) * 100) };
  }
  return { title: live ? "Live cost" : "Cost", value: usd(run.costUsd), of: `${live ? `of ${usd(run.budgetUsd)} cap` : `cap was ${usd(run.budgetUsd)}`}${payer}`, share: Math.min(100, run.budgetUsd > 0 ? (run.costUsd / run.budgetUsd) * 100 : 0) };
}

export function RunCost({ run, live }: { run: RunSummary; live: boolean }) {
  const spent = spentOf(run, live);
  return (
    <div className="w-fit text-sm text-muted">
      <span className="text-muted">{spent.title}</span> <strong className="font-medium text-ink tabular-nums">{spent.value}</strong> <span>{spent.of}</span>
      {live && <div className="mt-2 h-1 w-56 max-w-full rounded-full bg-soft" aria-hidden><div className="h-full rounded-full bg-ink" style={{ width: `${spent.share}%` }} /></div>}
    </div>
  );
}
