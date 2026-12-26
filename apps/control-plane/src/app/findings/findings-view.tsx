import { sectionTitle } from "../../components/controls.ts";
import { PageHead } from "../../components/page-head.tsx";
import { FindingRows, GoingRuns } from "../../components/findings-list.tsx";
import type { NavProject } from "../../projects/overview.ts";
import type { GoingRun, OpenFinding } from "../../projects/project-home.ts";

export function FindingsView({ projects, findings, going }: { projects: NavProject[]; findings: OpenFinding[]; going: GoingRun[] }) {
  const groups = projects.map((p) => ({ project: p, findings: findings.filter((f) => f.projectId === p.id) })).filter((g) => g.findings.length > 0);
  const quiet = projects.length - groups.length;
  return (
    <div className="flex flex-col gap-10">
      <PageHead flush title="Open defects" subtitle="Confirmed in the latest run of each plan and pull request, and not fixed yet. Mark one “Not a bug” and it leaves this list." />
      <GoingRuns runs={going} />
      {groups.length === 0 && <p className="text-lg">No confirmed defects are open.</p>}
      {groups.map(({ project, findings: own }) => (
        <section key={project.id} aria-labelledby={`findings-${project.id}`} className="flex flex-col gap-3.5">
          <h2 id={`findings-${project.id}`} className={`flex items-baseline gap-2 ${sectionTitle}`}>
            <a href={`/projects/${project.id}/overview`} className="-my-1.5 inline-block py-1.5 hover:underline hover:underline-offset-4">{project.name}</a>
            {projects.some((o) => o.id !== project.id && o.name === project.name) && <span className="text-base font-normal text-muted">{project.address}</span>}
            <span className="text-base font-normal text-muted tabular-nums">{own.length}</span>
          </h2>
          <FindingRows findings={own} />
        </section>
      ))}
      <p className="max-w-[75ch] text-muted">
        {groups.length > 0 && quiet > 0 ? (quiet === 1 ? `${projects.length === 2 ? "The other project has" : "One other project has"} no confirmed defects in its latest runs. ` : `The other ${quiet} projects have no confirmed defects in their latest runs. `) : ""}
        What is not settled, and rough edges, stay on their run.
      </p>
    </div>
  );
}
