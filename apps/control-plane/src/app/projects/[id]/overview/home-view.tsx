import { rowTitle, sectionTitle, stageTitle } from "../../../../components/controls.ts";
import { DefectCard, FindingRows, GoingRuns } from "../../../../components/findings-list.tsx";
import { LocalTime } from "../../../../components/local-time.tsx";
import { homeHeadline } from "../../../../projects/home-headline.ts";
import type { RunLine } from "../../../../projects/overview.ts";
import type { GoingRun, OpenFinding, PullRequestLine } from "../../../../projects/project-home.ts";
import { runResult } from "../../../../runs/run-result.ts";
import { runPath, runTitle } from "../../../../runs/status.ts";

const SHOWN_PULL_REQUESTS = 3;

const sourceOf = (run: RunLine) => run.savedPlan?.name ?? run.planName;

const confirmedFirst = (lines: PullRequestLine[]) => [...lines].sort((a, b) => Number(b.run.confirmed > 0) - Number(a.run.confirmed > 0));

function OpenDefects({ findings: [worst, ...others] }: { findings: OpenFinding[] }) {
  if (!worst) return null;
  return (
    <section aria-labelledby="open-findings" className="flex flex-col gap-4">
      <h2 id="open-findings" className={sectionTitle}>Open defects</h2>
      <DefectCard finding={worst} />
      {others.length > 0 && <FindingRows findings={others} />}
    </section>
  );
}

function PullRequests({ projectId, lines, total }: { projectId: string; lines: PullRequestLine[]; total: number }) {
  if (lines.length === 0) return null;
  return (
    <section aria-labelledby="home-pull-requests" className="flex flex-col gap-3.5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="home-pull-requests" className={sectionTitle}>Pull requests</h2>
        {total > lines.length && <a href={`/projects/${projectId}/pull-requests`} className="-my-2 inline-block py-2 font-medium underline underline-offset-4 hover:text-muted">All {total}<span className="sr-only"> pull requests</span></a>}
      </div>
      <ul className="divide-y divide-line border-y border-line">
        {lines.map((pr) => (
          <li key={pr.run.id}>
            <a href={runPath(pr.run.number)} className="group grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 gap-y-1 py-4 sm:grid-cols-[3.5rem_minmax(0,1fr)_auto]">
              <span className="leading-[26px] text-muted tabular-nums">#{pr.number}</span>
              <span className="min-w-0">
                <span className={`block group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4 ${rowTitle}`}>{pr.title ?? `Pull request #${pr.number}`}</span>
                <span className="mt-0.5 block text-muted">{pr.plan.ofPullRequest ? "Plan " : ""}{pr.plan.label}, {runTitle(pr.run.number)}</span>
              </span>
              <span className={`col-start-2 sm:max-w-[34ch] sm:col-start-auto sm:text-right ${pr.run.confirmed > 0 && !pr.run.unchecked ? "font-semibold text-ink" : "text-muted"}`}>{runResult(pr.run)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Latest({ run }: { run: RunLine | undefined }) {
  if (!run) return null;
  const source = sourceOf(run);
  return (
    <p className="text-muted">
      Latest run: <a href={runPath(run.number)} className="-my-2 inline-block py-2.5 text-ink underline underline-offset-4">{runTitle(run.number)}</a>{source ? `, ${source}` : ""}, <span className={run.status === "failed" ? "text-bad" : run.status === "stopped_budget" ? "text-warn" : undefined}>{runResult(run)}</span>, <LocalTime iso={run.createdAt.toISOString()} />
    </p>
  );
}

function NextStep({ projectId, runs, finished, open, going }: { projectId: string; runs: number; finished: number; open: number; going: boolean }) {
  if (going || open > 0) return null;
  const plan = <a href={`/projects/${projectId}`} className="text-ink underline underline-offset-4">plan</a>;
  if (runs === 0) return <p className="text-muted">Check the {plan}, then start a run to see what people find.</p>;
  if (finished === 0) return <p className="text-muted">Open the latest run to see why it stopped, then start another from the {plan}.</p>;
  return <p className="text-muted">Nothing confirmed is waiting for you. Start a run after your next change, or let your CI job start one for each pull request.</p>;
}

export function ProjectHomeView({ projectId, runs, finished, findings, going, latest, pullRequests, pullRequestCount }: { projectId: string; runs: number; finished: number; findings: OpenFinding[]; going: GoingRun[]; latest?: RunLine; pullRequests: PullRequestLine[]; pullRequestCount: number }) {
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <p className={stageTitle}>{homeHeadline(findings, runs, finished)}</p>
        <NextStep projectId={projectId} runs={runs} finished={finished} open={findings.length} going={going.length > 0} />
        {going.length > 0 ? <GoingRuns runs={going} /> : <Latest run={latest} />}
      </div>
      <OpenDefects findings={findings} />
      <PullRequests projectId={projectId} lines={confirmedFirst(pullRequests).slice(0, SHOWN_PULL_REQUESTS)} total={pullRequestCount} />
      {runs > 0 && <a href={`/projects/${projectId}/runs`} className="-my-2 w-fit py-2.5 font-medium underline underline-offset-4">View run history</a>}
    </div>
  );
}
