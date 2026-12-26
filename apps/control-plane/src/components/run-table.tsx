import type { RunLine } from "../projects/overview.ts";
import { runResult } from "../runs/run-result.ts";
import { runPath, runTitle } from "../runs/status.ts";
import { viaLabel } from "../runs/via.ts";
import { rowTitle } from "./controls.ts";
import { LocalTime } from "./local-time.tsx";

const cost = (r: RunLine) => r.tokenCap !== null ? `${(r.tokensUsed / 1_000_000).toFixed(2)}M tokens` : `$${r.costUsd.toFixed(2)}`;

export function resultTone(r: RunLine): string {
  if (r.status === "failed") return "text-bad";
  if (r.status === "running") return "text-ink";
  if (r.confirmed > 0 && !r.unchecked) return "font-semibold text-ink";
  if (r.status === "stopped_budget") return "text-warn";
  return "text-muted";
}

export function RunTable({ runs, project = true, brief = false }: { runs: RunLine[]; project?: boolean; brief?: boolean }) {
  return (
    <ol aria-label="Runs" className="divide-y divide-line border-y border-line">
      {runs.map((r) => {
        const planName = r.savedPlan?.name ?? r.planName;
        const planTitle = r.savedPlan?.title || planName || null;
        return (
          <li key={r.id}>
            <a href={runPath(r.number)} className="group grid grid-cols-1 gap-x-6 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <span className="min-w-0">
                <span className={`block group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4 ${rowTitle} ${planTitle ? "" : "text-muted"}`}>{planTitle ?? "No linked plan"}</span>
                <span className="mt-0.5 block wrap-anywhere text-muted">{[
                  runTitle(r.number),
                  project && (r.projectSite ? `${r.projectName} (${r.projectSite})` : r.projectName),
                  planName !== planTitle && planName,
                  ...(brief ? [] : [
                    r.startedVia && viaLabel(r.startedVia),
                    `${r.goalsReached} of ${r.goalsTotal} ${r.goalsTotal === 1 ? "goal" : "goals"} worked`,
                    cost(r),
                  ]),
                ].filter(Boolean).join(", ")}</span>
              </span>
              <span className="flex flex-wrap items-baseline gap-x-[18px] sm:block sm:max-w-[34ch] sm:text-right">
                <span className={`sm:block ${resultTone(r)}`}>{runResult(r)}</span>
                <span className="text-muted sm:mt-0.5 sm:block"><LocalTime iso={r.createdAt.toISOString()} /></span>
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}
