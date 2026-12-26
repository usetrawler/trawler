"use client";
import { Cursor } from "../../../components/person.tsx";
import { rowTitle, sectionTitle } from "../../../components/controls.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { runPath, runTitle } from "../../../runs/status.ts";
import { toneOf } from "./person-tones.ts";
import { prLabel } from "./run-types.ts";

export function PullRequestPlan({ run, live }: { run: RunSummary; live: boolean }) {
  const plan = run.prPlan;
  if (!plan) return null;
  const pr = prLabel(plan.number);
  const heading = live ? "What this run checks" : "What this run checked";
  if (plan.goals.length === 0) {
    return (
      <section id="pr-plan" aria-labelledby="pr-plan-heading" className="mb-10 flex max-w-3xl flex-col gap-1">
        <h2 id="pr-plan-heading" className={sectionTitle}>{heading}</h2>
        <p className="text-sm text-muted">{plan.note ?? (live ? `Trawler is reading ${pr} to choose who tries what.` : plan.mode === "both" ? `No goals were written for ${pr}, so the project's plan ran as it is.` : `The run ended before Trawler chose goals for ${pr}.`)}</p>
      </section>
    );
  }
  const people = run.personas.map((p, i) => ({ ...p, tone: toneOf(i), goals: plan.goals.filter((g) => g.personaId === p.id) })).filter((p) => p.goals.length > 0);
  const unassigned = plan.goals.filter((g) => !run.personas.some((p) => p.id === g.personaId));
  const origin = plan.reused ? (plan.createdByRun ? <>reused from <a href={runPath(plan.createdByRun)} className="underline underline-offset-4 hover:text-ink">{runTitle(plan.createdByRun)}</a></> : "reused") : "written in this run";
  return (
    <section id="pr-plan" aria-labelledby="pr-plan-heading" className="mb-10 flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="pr-plan-heading" className={sectionTitle}>{heading}</h2>
        <p className="text-sm text-muted">{plan.mode === "both" ? `Goals Trawler wrote for ${pr}, added to the project's plan, which runs as it is.` : `Goals Trawler wrote for ${pr} from its title, description and changed files. Only these run; the project's own plan does not.`}</p>
      </div>
      {plan.brief && (
        <figure className="flex flex-col gap-1 pl-4">
          <blockquote className="break-words whitespace-pre-line">{plan.brief}</blockquote>
          <figcaption className="text-sm text-muted">From {pr}, written by Trawler for the people</figcaption>
        </figure>
      )}
      <ul aria-label="People and their goals" className="divide-y divide-line border-y border-line">
        {people.map((p) => (
          <li key={p.id} className="flex gap-3 py-3">
            <Cursor tone={p.tone} className="mt-1 size-[18px]" />
            <div className="min-w-0 flex-1">
              <h3 className={rowTitle}>{p.name}</h3>
              <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5 text-sm marker:text-muted">
                {p.goals.map((g) => <li key={g.id} className="break-words">{g.instruction}</li>)}
              </ol>
            </div>
          </li>
        ))}
        {unassigned.length > 0 && (
          <li className="py-3 pl-10">
            <h3 className={rowTitle}>Anyone</h3>
            <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5 text-sm marker:text-muted">
              {unassigned.map((g) => <li key={g.id} className="break-words">{g.instruction}</li>)}
            </ol>
          </li>
        )}
      </ul>
      {plan.version !== null && (
        <p className="text-sm text-muted">
          <a href={`${runPath(run.number)}/plan`} className="underline underline-offset-4 hover:text-ink">{`${plan.number ? `PR #${plan.number}` : "Pull request plan"} v${plan.version}`}</a> · {origin}
        </p>
      )}
    </section>
  );
}
