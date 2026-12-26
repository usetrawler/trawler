import { SECOND_TRY, toneOf } from "../app/runs/[id]/person-tones.ts";
import { listed } from "../projects/home-headline.ts";
import type { GoingRun, OpenFinding } from "../projects/project-home.ts";
import { findingAnchor } from "../runs/finding-anchor.ts";
import { runPath, runTitle } from "../runs/status.ts";
import { rowTitle, secondaryButton } from "./controls.ts";
import { LocalTime } from "./local-time.tsx";
import { ConfirmedMark, Person } from "./person.tsx";
import { Severity } from "./severity.tsx";

const toneFor = (f: OpenFinding) => (f.personIndex === null ? undefined : toneOf(f.personIndex));
const hrefOf = (f: OpenFinding) => `${runPath(f.runNumber)}#${findingAnchor(f.key)}`;

function goingLine(run: GoingRun): string {
  if (run.status === "queued") return `${run.projectName} is waiting for a runner`;
  if (run.inside.length === 0) return `Trawler is working on ${run.projectName}`;
  return `${listed(run.inside)} ${run.inside.length === 1 ? "is" : "are"} using ${run.projectName}`;
}

export function GoingRuns({ runs }: { runs: GoingRun[] }) {
  if (runs.length === 0) return null;
  return (
    <ul aria-label="Running now" className="flex flex-col gap-2.5">
      {runs.map((run) => (
        <li key={run.id} className="stage grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-[18px] gap-y-3 rounded-stage p-4 text-ink sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:pl-5">
          <span aria-hidden className={`size-[9px] rounded-full ${run.status === "queued" ? "border border-current" : "animate-pulse bg-current motion-reduce:animate-none"}`} />
          <span className="min-w-0 wrap-anywhere"><span className="mr-2 text-lg font-medium">{goingLine(run)}</span> <span className="text-muted">{runTitle(run.number)}{run.savedPlan ? `, ${run.savedPlan.name}` : ""}{run.status === "running" && `, ${run.goalsReached} of ${run.goalsTotal} goals worked so far`}</span></span>
          <a href={runPath(run.number)} className={`max-sm:col-span-2 ${secondaryButton}`}>Watch<span className="sr-only"> {runTitle(run.number)}</span></a>
        </li>
      ))}
    </ul>
  );
}

function Where({ finding, project }: { finding: OpenFinding; project?: string }) {
  return <span>{project && `${project}, `}{finding.source}, <LocalTime iso={finding.reportedAt.toISOString()} /></span>;
}

export function DefectCard({ finding, project }: { finding: OpenFinding; project?: string }) {
  return (
    <a href={hrefOf(finding)} className={`group grid gap-1 rounded-card bg-panel p-3 ring-1 ring-line hover:ring-ink sm:gap-6 ${finding.screenshot ? "sm:grid-cols-[minmax(0,260px)_minmax(0,1fr)]" : ""}`}>
      {finding.screenshot && <img src={`/api/artifacts/${finding.screenshot}`} alt="" width={1280} height={720} className="h-auto w-full self-start rounded-lg ring-1 ring-line" />}
      <span className={`flex min-w-0 flex-col items-start gap-2.5 px-1.5 pt-3 pb-2 sm:py-2.5 sm:pr-4 ${finding.screenshot ? "sm:pl-0" : "sm:pl-3"}`}>
        <span className="flex flex-wrap items-center gap-x-[18px] gap-y-1"><Severity severity={finding.severity} />{finding.person && <Person tone={toneFor(finding)} name={finding.person} />}</span>
        <strong className="text-xl font-semibold text-balance wrap-anywhere">{finding.title}</strong>
        <span className="flex flex-wrap items-center gap-x-[18px] gap-y-1 text-muted"><span className="inline-flex text-ink"><ConfirmedMark tone={toneFor(finding)} second={SECOND_TRY} /></span><Where finding={finding} project={project} /></span>
      </span>
    </a>
  );
}

export function FindingRows({ findings, projectOf }: { findings: OpenFinding[]; projectOf?: (f: OpenFinding) => string | undefined }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {findings.map((f) => (
        <li key={`${f.runNumber}:${f.key}`}>
          <a href={hrefOf(f)} className="group grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <span className="min-w-0">
              <span className={`block group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4 ${rowTitle}`}>{f.title}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-[18px] gap-y-1 text-muted"><Severity severity={f.severity} />{f.person && <Person tone={toneFor(f)} name={f.person} />}<Where finding={f} project={projectOf?.(f)} /></span>
            </span>
            <ConfirmedMark tone={toneFor(f)} second={SECOND_TRY} />
          </a>
        </li>
      ))}
    </ul>
  );
}
