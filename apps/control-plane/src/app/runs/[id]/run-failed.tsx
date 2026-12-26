"use client";
import { sectionTitle } from "../../../components/controls.ts";
import { Person } from "../../../components/person.tsx";
import { isModelFault } from "../../../runs/model-fault.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { toneOf } from "./person-tones.ts";
import { plural, type View } from "./run-types.ts";
import { nameList } from "./verdict.ts";

interface Cause {
  text: string;
  who: string[];
  model: boolean;
}

export function causesOf(run: RunSummary): Cause[] {
  const names = new Map(run.personas.map((p) => [p.id, p.name]));
  const causes = new Map<string, Cause>();
  for (const job of run.jobs) {
    if (job.status !== "failed" || !job.error) continue;
    const text = job.error.trim();
    const who = names.get(job.persona_key ?? "") ?? "Trawler";
    const known = causes.get(text);
    if (!known) causes.set(text, { text, who: [who], model: isModelFault(job, text) });
    else if (!known.who.includes(who)) known.who.push(who);
  }
  return [...causes.values()];
}

export function RunFailed({ run, view, host, headline, actions }: { run: RunSummary; view: View; host: string; headline: string; actions: React.ReactNode }) {
  const causes = causesOf(run);
  const said = causes.length === 1 && causes[0]!.text.replace(/[.\s]+$/, "").toLowerCase() === headline.toLowerCase();
  const model = causes.length > 0 && causes.every((c) => c.model);
  const link = "underline underline-offset-4 hover:text-muted";
  const steps = model
    ? [
        <><a href="/settings?section=model" className={link}>Open your AI key and model</a> in Settings.</>,
        "Check that the key still has credit and that the model is available.",
        "Run it again. The same plan and spending limit are used.",
      ]
    : [
        <><a href={run.target} target="_blank" rel="noreferrer" className={link}>Open {host}<span className="sr-only"> (opens in a new tab)</span></a> in your own browser.</>,
        "If you see an error too, restart or redeploy that environment.",
        "Run it again. The same plan and spending limit are used.",
      ];
  const untried = view.personas.map((p, i) => ({ ...p, tone: toneOf(i) })).filter((p) => p.goals.length > 0 && p.goals.every((g) => g.status === null));
  return (
    <div>
      <section aria-labelledby="run-failed" className={`grid gap-x-14 gap-y-7 rounded-card bg-panel p-9 ring-1 ring-line max-md:px-[18px] max-md:py-[22px] ${said ? "" : "md:grid-cols-2"}`}>
        {!said && <div className="flex min-w-0 flex-col gap-4">
          {causes.length === 0 && <p className="text-muted">Trawler did not record why the run stopped.</p>}
          {causes.map((c) => (
            <div key={c.text}>
              <p className="text-muted">{c.model ? "The AI model answered" : `${nameList(c.who)} got this from ${host}`}</p>
              <p className={`mt-1.5 font-mono font-semibold wrap-anywhere ${c.text.length <= 60 ? "text-2xl max-md:text-xl" : "text-base"}`}>{c.text}</p>
            </div>
          ))}
        </div>}
        <div className="min-w-0">
          <h2 id="run-failed" className={sectionTitle}>{model ? "Check your AI key, then run it again" : "Check the address, then run it again"}</h2>
          <ol className="mt-3 flex flex-col gap-[5px]">
            {steps.map((step, i) => <li key={i} className="grid grid-cols-[20px_minmax(0,1fr)] gap-1.5"><span aria-hidden className="text-muted">{i + 1}</span><span>{step}</span></li>)}
          </ol>
          <div className="mt-5 flex flex-col items-start gap-3">{actions}</div>
        </div>
      </section>
      {untried.length > 0 && (
        <section aria-labelledby="untried" className="mt-16 max-md:mt-12">
          <h2 id="untried" className={sectionTitle}>Nobody got to these</h2>
          <p className="mt-0.5 text-muted">Nothing was lost. The next run tries all of them.</p>
          <ul className="mt-3.5 divide-y divide-line border-y border-line">
            {untried.map((p) => <li key={p.id} className="flex items-center justify-between gap-6 py-4"><Person tone={p.tone} name={p.name} /><span className="shrink-0 text-muted">{plural(p.goals.length, "goal", "goals")}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
