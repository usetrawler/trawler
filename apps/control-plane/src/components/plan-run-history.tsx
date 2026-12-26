import { link, sectionTitle, tapArea } from "./controls.ts";
import type { RunLine } from "../projects/overview.ts";
import { RunTable } from "./run-table.tsx";

export function PlanRunHistory({ runs, more, newest }: { runs: RunLine[]; more?: string; newest?: string }) {
  return (
    <section className="flex flex-col gap-2" aria-label="Runs of this plan">
      <h2 className={sectionTitle}>Runs of this plan</h2>
      {runs.length > 0 ? <RunTable runs={runs} project={false} /> : <p className="text-sm text-muted">No runs here yet.</p>}
      {(more || newest) && (
        <div className="flex flex-wrap gap-4 text-sm">
          {newest && <a href={newest} className={link}>Newest runs</a>}
          {more && <a href={more} className={`${tapArea} ${link}`}>{newest ? "Older runs" : "More runs"}</a>}
        </div>
      )}
    </section>
  );
}
