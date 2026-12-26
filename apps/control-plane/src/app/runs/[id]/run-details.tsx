"use client";
import { Fragment } from "react";
import type { RunSummary } from "../../../runs/runs.ts";
import { webLink } from "../../../lib/web-link.ts";
import { Facts, type Fact } from "../../../components/facts.tsx";
import { LocalTime } from "../../../components/local-time.tsx";
import { viaClient } from "../../../runs/via.ts";
import { type View, usd, plural, prLabel } from "./run-types.ts";

function PullRequestSubject({ pr }: { pr: NonNullable<RunSummary["pullRequest"]> }) {
  const label = `${pr.number ? `PR #${pr.number}` : "Pull request"}${pr.title ? ` ${pr.title}` : ""}`;
  const href = webLink(pr.url);
  const where = [pr.repository, pr.branch, pr.commit?.slice(0, 7)].filter(Boolean).join(", ");
  return (
    <div className="flex flex-col gap-0.5">
      <p className="break-words">
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-muted">{label}<span aria-hidden> ↗</span><span className="sr-only"> (opens in a new tab)</span></a> : label}
      </p>
      {where && <p className="font-mono text-sm break-words text-muted">{where}</p>}
    </div>
  );
}

const inMillions = (tokens: number, digits: number) => `${(tokens / 1_000_000).toFixed(digits)}M`;

function spentLine(run: RunSummary): string {
  const spent = run.tokenCap ? `${inMillions(run.tokensUsed, 2)} of ${inMillions(run.tokenCap, 1)} tokens` : `${usd(run.costUsd)} of ${usd(run.budgetUsd)}`;
  return `${spent}${run.paidBy === "trawler" ? ", paid by Trawler" : ""}`;
}

const TIME_LABEL: Record<string, string> = { succeeded: "Finished", stopped_budget: "Stopped", cancelled: "Stopped", failed: "Stopped", running: "Started", queued: "Queued" };

export function RunFacts({ run, view, host }: { run: RunSummary; view: View; host: string }) {
  const { reached, total } = view.coverage;
  const started = run.status === "succeeded" || run.goals.length > 0;
  const facts: Fact[] = [];
  if (total > 0 && view.live) facts.push(["Goals", `${reached} of ${total} worked so far`]);
  else if (total > 0 && run.cancelReason !== "nothing_to_test") facts.push(["Goals", started ? `${reached} of ${total} worked` : `none of ${total} tried`]);
  facts.push(["Spent", spentLine(run)]);
  const at = view.live ? (run.startedAt ?? run.createdAt) : (run.finishedAt ?? run.createdAt);
  facts.push([TIME_LABEL[run.status] ?? "Finished", <LocalTime key="at" iso={new Date(at).toISOString()} />]);
  facts.push(["Where", host]);
  return <Facts facts={facts} className="mt-[22px]" />;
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

export function RunDetails({ run, live, startedBy = null }: { run: RunSummary; live: boolean; startedBy?: string | null }) {
  const started = run.startedAt ?? run.createdAt;
  const duration = run.startedAt && run.finishedAt ? took(run.startedAt, run.finishedAt) : null;
  const rows: Array<[string, React.ReactNode]> = [
    ["Spent", `${spentLine(run)}${run.tokenCap ? ", price unknown" : ""}`],
    ["Model", <span key="model" className="font-mono text-sm">{run.agentModel}</span>],
    ...(run.judgeModel && run.judgeModel !== run.agentModel ? [["Model that compares the tries", <span key="judge" className="font-mono text-sm">{run.judgeModel}</span>] as [string, React.ReactNode]] : []),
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
      {live && <p className="text-muted">What it cost and how long it took are final when the run ends.</p>}
      {!live && run.execution === "own" && <p className="text-sm text-muted">This run came from CI. Start it again from there.</p>}
    </div>
  );
}
