"use client";
import { Cursor } from "../../../components/person.tsx";
import { useId } from "react";
import { sectionTitle } from "../../../components/controls.ts";
import type { PersonaState } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { workedLine } from "../../../runs/coverage.ts";
import type { GoalBlocker } from "@usetrawler/protocol";
import { toneOf } from "./person-tones.ts";
import { type View, plural } from "./run-types.ts";

const PERSONA_LABEL: Record<PersonaState, [string, string]> = {
  waiting: ["Waiting", "text-muted"], exploring: ["Exploring", "text-ink"], standby: ["On standby", "text-muted"], reached: ["Goal reached", "text-ok"], missed: ["Goal not reached", "text-warn"],
  finished: ["Finished", "text-ink"], failed: ["Could not finish", "text-bad"], cancelled: ["Stopped", "text-muted"],
};

type Person = View["personas"][number];
const triedNothing = (p: Person) => p.state === "finished" && p.goals.every((g) => g.status === null);

export function personLine(p: Person): string {
  const reached = p.goals.filter((g) => g.status === "reached").length;
  if (p.state === "reached") return p.goals.length === 1 ? "Reached the goal." : `Reached all ${p.goals.length} goals.`;
  if (p.state === "missed") {
    const missed = p.goals.find((g) => g.status === "failed");
    if (!missed) return "Did not reach a goal.";
    return missed.note || `Did not reach: ${missed.goal}`;
  }
  if (p.state === "failed") return p.error ? `Could not finish: ${p.error}` : "Could not finish.";
  if (p.state === "cancelled") return p.hadTurn ? "Stopped before the end." : "Stopped before their turn.";
  if (p.state === "waiting") return p.hadTurn ? `Reached ${p.goals.filter((g) => g.status === "reached").length} of ${p.goals.length} so far; waiting for their next turn.` : "Waiting for their turn.";
  if (triedNothing(p)) return "Left without trying a goal.";
  if (p.state === "standby") return "Goals done; on standby for the others.";
  if (p.state === "exploring") {
    const next = p.goals.find((g) => !g.status);
    return next ? `Working on: ${next.goal}` : "Exploring.";
  }
  return `Reached ${reached} of ${p.goals.length} ${p.goals.length === 1 ? "goal" : "goals"}.`;
}

export const BLOCKED_LABEL: Record<GoalBlocker, string> = { product: "the product stopped them", setup: "the setup lacked what it needed", person: "they could not find the way" };

export function outcome(view: View): { people: string; goals: string } {
  const everyGoal = view.personas.filter((p) => p.state === "reached").length;
  const people = view.personas.length;
  return {
    people: `${everyGoal} of ${plural(people, "person", "people")} reached every goal.`,
    goals: workedLine(view.coverage, view.coverage.total, (n) => plural(n, "goal", "goals")),
  };
}

export function PeopleColumn({ view, steps, onShow, title = view.live ? "Right now" : "Goals", intro }: { view: View; steps: Map<string, number>; onShow: (personId: string) => void; title?: string; intro?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col">
      <h2 id={id} className={sectionTitle}>{title}</h2>
      {intro && <p className="mb-1 text-sm text-muted">{intro}</p>}
      {!view.live && <p className="text-sm text-muted">{outcome(view).people} {outcome(view).goals}</p>}
      <ul aria-label="People" className="mt-3">
        {view.personas.map((p, i) => {
          const [state, tone] = triedNothing(p) ? ["No goal tried", "text-muted"] : PERSONA_LABEL[p.state];
          const reached = p.goals.filter((g) => g.status === "reached").length;
          const colour = toneOf(i);
          return (
            <li key={p.id} className="border-t border-line py-4 first:border-t-0 first:pt-1">
              <div className="flex items-center gap-2.5">
                <Cursor tone={colour} className={`size-[18px] ${p.state === "exploring" ? "motion-safe:animate-pulse" : ""}`} />
                <strong className="min-w-0 font-medium break-words">{p.name}</strong>
                <span className={`text-sm ${tone}`}>{state}</span>
                <span className="ml-auto shrink-0 text-sm text-muted tabular-nums">{reached} of {plural(p.goals.length, "goal", "goals")}</span>
              </div>
              <div className="mt-1.5 pl-7 text-sm text-muted">
                <p className="break-words">{personLine(p)}</p>
                <ul aria-label={`Goals of ${p.name}`} className="mt-2 flex flex-col gap-1.5">
                  {p.goals.map((g) => (
                    <li key={g.id} className="break-words">
                      <span aria-hidden className={g.status === "reached" ? "text-ok" : g.status === "failed" ? "text-bad" : ""}>{g.status === "reached" ? "✓" : g.status === "failed" ? "✕" : "·"}</span>
                      <span className="sr-only">{g.status === "reached" ? "Reached: " : g.status === "failed" ? "Not reached: " : "No answer: "}</span> <span className="text-ink">{g.goal}</span>
                      {g.status === "failed" && g.blockedBy && <span> · {BLOCKED_LABEL[g.blockedBy]}</span>}
                      {g.note && <span> — {g.note}</span>}
                    </li>
                  ))}
                </ul>
                {(p.defects > 0 || p.friction > 0) && <span className="mt-1 block">{plural(p.defects, "defect report", "defect reports")} · {plural(p.friction, "rough edge", "rough edges")}</span>}
                <button type="button" onClick={() => onShow(p.id)} className="mt-1.5 -mb-2 py-2.5 text-left underline underline-offset-4 hover:text-ink">What {p.name} did{steps.get(p.id) ? ` · ${plural(steps.get(p.id)!, "step", "steps")}` : ""}</button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function stepsOf(run: RunSummary): Map<string, number> {
  const steps = new Map<string, number>();
  for (const j of run.jobs) if (j.kind === "role_session" && j.persona_key) steps.set(j.persona_key, (steps.get(j.persona_key) ?? 0) + Number(j.steps ?? 0));
  return steps;
}
