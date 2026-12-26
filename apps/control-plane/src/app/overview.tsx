import { rowTitle, secondaryButton, sectionTitle } from "../components/controls.ts";
import { DefectCard, FindingRows, GoingRuns } from "../components/findings-list.tsx";
import { LocalTime } from "../components/local-time.tsx";
import { PageHead, PrimaryLink } from "../components/page-head.tsx";
import { resultTone, RunTable } from "../components/run-table.tsx";
import { listed } from "../projects/home-headline.ts";
import type { ProjectLine, RunLine } from "../projects/overview.ts";
import type { GoingRun, OpenFinding } from "../projects/project-home.ts";
import { findingAnchor } from "../runs/finding-anchor.ts";
import { runResult } from "../runs/run-result.ts";
import { runPath } from "../runs/status.ts";

const ROWS_SHOWN = 4;

export function workspaceHeadline(findings: OpenFinding[], projects: ProjectLine[]): { title: string; where: string | null } {
  if (!projects.some((p) => p.lastRun)) return { title: "No runs yet", where: null };
  if (findings.length === 0) return { title: "No confirmed defects are open", where: null };
  const title = findings.length === 1 ? "1 confirmed defect is open" : `${findings.length} confirmed defects are open`;
  const seen = findings.length === 1 ? "It was seen twice." : "Each was seen twice.";
  const named = projects.flatMap((p) => {
    const open = findings.filter((f) => f.projectId === p.id).length;
    return open > 0 ? [{ open, name: p.site ? `${p.name} (${p.site})` : p.name }] : [];
  });
  if (named.length > 3) return { title, where: `In ${named.length} projects. ${seen}` };
  if (named.length === 1) return { title, where: `${findings.length === 1 ? "In" : findings.length === 2 ? "Both in" : "All in"} ${named[0]!.name}. ${seen}` };
  return { title, where: `${listed(named.map((n) => `${n.open} in ${n.name}`))}. ${seen}` };
}

function ProjectRow({ project, open, going }: { project: ProjectLine; open: number; going: boolean }) {
  const run = project.lastRun;
  const defects = open > 0 && <span className="font-semibold text-ink">{open} open {open === 1 ? "defect" : "defects"}</span>;
  return (
    <li>
      <a href={`/projects/${project.id}/overview`} className="group block py-3.5">
        <span className={`block group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4 ${rowTitle}`}>{project.name}</span>
        {project.site && <span className="block break-all text-muted">{project.site}</span>}
        <span className="block text-muted">
          {!run ? "No runs yet" : going ? <>Running now{defects && <>, {defects}</>}</> : <>{defects || <span className={resultTone(run)}>{runResult(run)}</span>}, <LocalTime iso={run.createdAt.toISOString()} /></>}
        </span>
      </a>
    </li>
  );
}

export function Overview({ projects, recent, findings, going }: { projects: ProjectLine[]; recent: RunLine[]; findings: OpenFinding[]; going: GoingRun[] }) {
  const [worst, ...others] = findings;
  const nameOf = (f: OpenFinding) => projects.find((p) => p.id === f.projectId)?.name;
  const byActivity = [...projects.filter((p) => p.lastRun), ...projects.filter((p) => !p.lastRun)];
  const { title, where } = workspaceHeadline(findings, projects);
  const main = worst !== undefined || recent.length > 0;
  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-7">
        <PageHead
          title={title}
          conclusion
          subtitle={where ?? (recent.length === 0 ? "Start a run from a project's plan to see what people find." : undefined)}
          action={worst ? <><a href="/runs/new" className={secondaryButton}>Start run</a><PrimaryLink href={`${runPath(worst.runNumber)}#${findingAnchor(worst.key)}`}>{findings.length === 1 ? "Open the defect" : "Open the worst one"}</PrimaryLink></> : <PrimaryLink href="/runs/new">Start run</PrimaryLink>}
          flush
        />
        <GoingRuns runs={going} />
      </div>
      <div className={`grid gap-x-14 gap-y-12 ${main ? "wide:grid-cols-[minmax(0,1fr)_320px]" : ""}`}>
        {main && (
          <div className="flex min-w-0 flex-col gap-14">
            {worst && (
              <section aria-labelledby="overview-defects" className="flex flex-col gap-4">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 id="overview-defects" className={sectionTitle}>Open defects</h2>
                  <a href="/findings" className="-my-2 inline-block py-2 font-medium underline underline-offset-4 hover:text-muted">See all {findings.length}<span className="sr-only"> open defects</span></a>
                </div>
                <DefectCard finding={worst} project={nameOf(worst)} />
                {others.length > 0 && <FindingRows findings={others.slice(0, ROWS_SHOWN)} projectOf={nameOf} />}
              </section>
            )}
            {recent.length > 0 && (
              <section aria-labelledby="recent-runs" className="flex flex-col gap-3.5">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 id="recent-runs" className={sectionTitle}>Recent runs</h2>
                  <a href="/runs" className="-my-2 inline-block py-2 font-medium underline underline-offset-4 hover:text-muted">All runs</a>
                </div>
                <RunTable runs={recent} brief />
              </section>
            )}
          </div>
        )}
        <section aria-labelledby="overview-projects" className="flex min-w-0 flex-col gap-3.5">
          <h2 id="overview-projects" className={sectionTitle}>Projects</h2>
          <ul aria-label="Projects" className="divide-y divide-line border-y border-line">
            {byActivity.map((p) => <ProjectRow key={p.id} project={p} open={findings.filter((f) => f.projectId === p.id).length} going={going.some((r) => r.projectId === p.id)} />)}
          </ul>
          <a href="/new" className="-my-1 w-fit py-2 font-medium underline underline-offset-4 hover:text-muted">Add a project</a>
        </section>
      </div>
    </div>
  );
}
