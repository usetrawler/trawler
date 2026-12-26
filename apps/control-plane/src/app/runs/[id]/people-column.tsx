"use client";
import { PersonFlag } from "../../../components/person.tsx";
import { useId } from "react";
import { sectionTitle } from "../../../components/controls.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import type { GoalBlocker } from "@usetrawler/protocol";
import { toneOf } from "./person-tones.ts";
import { type View, plural } from "./run-types.ts";

type Person = View["personas"][number];
const triedNothing = (p: Person) => p.state === "finished" && p.goals.every((g) => g.status === null);

export function personLine(p: Person): string {
  const total = p.goals.length;
  const reached = p.goals.filter((g) => g.status === "reached").length;
  const score = total === 1 ? (reached === 1 ? "The goal worked" : "The goal did not work") : reached === total ? (total === 2 ? "Both goals worked" : `All ${total} goals worked`) : `${reached} of ${total} goals worked`;
  if (triedNothing(p)) return "Left without trying a goal.";
  switch (p.state) {
    case "failed": return p.error ? `Could not finish: ${p.error}` : "Could not finish.";
    case "cancelled": return p.hadTurn ? `Stopped before the end. ${score}.` : "Stopped before their turn.";
    case "waiting": return p.hadTurn ? `Waiting for their next turn. ${reached} of ${total} worked so far.` : "Waiting for their turn.";
    case "standby": return "Done, and staying around in case the others need them.";
    case "exploring": return `Working now. ${reached} of ${total} worked so far.`;
    default: return `${score}.`;
  }
}

export const BLOCKED_LABEL: Record<GoalBlocker, string> = { product: "The product stopped them", setup: "The setup lacked what it needed", person: "They could not find the way" };

function GoalMark({ status }: { status: string | null }) {
  if (status !== "reached" && status !== "failed") return <span aria-hidden className="mt-[7px] ml-[3px] size-[9px] rounded-full border-[1.5px] border-edge" />;
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`mt-1 size-4 ${status === "reached" ? "text-ok" : "text-bad"}`}>
      <path d={status === "reached" ? "M3 8.5l3.2 3.2L13 4.8" : "M4 4l8 8M12 4l-8 8"} />
    </svg>
  );
}

const SAID: Record<string, string> = { reached: "Worked: ", failed: "Did not work: " };

export function GoalList({ goals, label }: { goals: Person["goals"]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2.5">
      {goals.map((g) => {
        const note = [g.status === "failed" && g.blockedBy ? `${BLOCKED_LABEL[g.blockedBy]}.` : "", g.note].filter(Boolean).join(" ");
        return (
          <li key={g.id} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2">
            <GoalMark status={g.status} />
            <span className="min-w-0 wrap-anywhere">
              <span className="sr-only">{SAID[g.status ?? ""] ?? "Not finished: "}</span>{g.goal}
              {note && <small className="block text-[14px] leading-[21px] text-muted">{note}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function PeopleColumn({ view, steps, onShow, title, intro, wide = false }: { view: View; steps: Map<string, number>; onShow: (personId: string) => void; title: string; intro?: string; wide?: boolean }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className={sectionTitle}>{title}</h2>
      {intro && <p className="mt-0.5 max-w-[68ch] text-muted">{intro}</p>}
      <ul aria-label="People" className={`mt-[22px] ${wide ? "grid gap-x-12 gap-y-10 md:grid-cols-[repeat(auto-fit,minmax(330px,1fr))]" : "flex flex-col gap-9"}`}>
        {view.personas.map((p, i) => {
          const taken = steps.get(p.id);
          return (
            <li key={p.id} className="min-w-0">
              <PersonFlag tone={toneOf(i)} name={p.name} />
              <p className={`mt-1.5 mb-4 wrap-anywhere ${p.state === "failed" ? "text-bad" : "text-muted"}`}>{personLine(p)}</p>
              <GoalList goals={p.goals} label={`Goals of ${p.name}`} />
              {(taken || p.hadTurn || p.state === "exploring") && <button type="button" onClick={() => onShow(p.id)} className="mt-1 py-2.5 text-left font-medium underline underline-offset-4 hover:text-muted">What {p.name} did{taken ? `, ${plural(taken, "step", "steps")}` : ""}</button>}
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
