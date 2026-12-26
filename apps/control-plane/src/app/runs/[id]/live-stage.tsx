import { useState } from "react";
import { Cursor, Person } from "../../../components/person.tsx";
import { ClockTime } from "../../../components/local-time.tsx";
import { findingAnchor } from "../../../runs/finding-anchor.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { chatItems, type ChatItem } from "./conversation-chat.tsx";
import { SECOND_TRY, toneOf, type PersonTone } from "./person-tones.ts";
import type { View } from "./run-types.ts";

const EARLIER = 3;
const TOLD = 5;
const LONG_LINE = 90;
const CHECKED: Record<string, string> = { confirmed: "Confirmed: a second try saw it too.", refuted: "Ruled out by a second try.", inconclusive: "Not settled by a second try." };

export interface Scene {
  key: string;
  name: string;
  tone: PersonTone;
  line: string;
  aim: string | null;
  earlier: RunSummary["activity"];
}

export function scenesOf(run: RunSummary, view: View): Scene[] {
  const people = view.personas.flatMap((p, i): Scene[] => {
    if (p.state !== "exploring") return [];
    const [latest, ...before] = run.activity.filter((a) => a.personaKey === p.id);
    const next = p.goals.find((g) => g.status === null);
    return [{ key: p.id, name: p.name, tone: toneOf(i), line: latest?.text ?? "Just went in", aim: next ? `Trying: ${next.goal}` : null, earlier: before.slice(0, EARLIER) }];
  });
  if (people.length > 0) return people;
  const checking = run.jobs.filter((j) => (j.kind === "replay" || j.kind === "judge") && j.status === "leased");
  const job = checking.find((j) => j.kind === "replay") ?? checking[0];
  if (!job) return [];
  const title = run.findings.find((f) => f.key === job.finding_key)?.title;
  const own = run.activity.filter((a) => a.personaKey === null && a.kind === "replay");
  const line = job.kind === "judge" ? "Comparing what both tries saw" : own[0]?.text ?? "Following the same steps, not knowing what was wrong";
  return [{ key: "second", name: "Second try", tone: SECOND_TRY, line, aim: title ? `Checking: ${title}` : null, earlier: job.kind === "judge" ? own.slice(0, EARLIER) : own.slice(1, EARLIER + 1) }];
}

function Now({ scenes }: { scenes: Scene[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const scene = scenes.find((s) => s.key === picked) ?? scenes[0];
  return (
    <section aria-label="Right now" className="flex min-h-[340px] flex-col rounded-[10px] bg-panel p-6 max-sm:min-h-0 sm:px-8 sm:py-9">
      {!scene ? (
        <p className="my-auto max-w-[32ch] text-xl font-semibold text-balance">Nobody is inside your app right now</p>
      ) : (
        <>
          {scenes.length > 1 ? (
            <div role="group" aria-label="Who to watch" className="-mx-2 -mt-2 flex flex-wrap gap-1">
              {scenes.map((s) => (
                <button key={s.key} type="button" aria-pressed={s === scene} onClick={() => setPicked(s.key)} className="inline-flex min-h-10 items-center rounded-md px-2.5 opacity-75 hover:opacity-100 aria-pressed:bg-soft aria-pressed:opacity-100"><Person tone={s.tone} name={s.name} /></button>
              ))}
            </div>
          ) : <Person tone={scene.tone} name={scene.name} />}
          <p className={`mt-3.5 font-semibold tracking-[-0.026em] text-pretty wrap-anywhere ${scene.line.length > LONG_LINE ? "max-w-[44ch] text-xl" : "max-w-[24ch] text-[30px] leading-[37px] max-sm:text-2xl"}`}>{scene.line.replace(/([^.])\.$/, "$1")}</p>
          {scene.aim && <p className="mt-3.5 max-w-[62ch] wrap-anywhere text-muted">{scene.aim}</p>}
          {scene.earlier.length > 0 && (
            <ul aria-label={`Before that, ${scene.name}`} className="mt-auto flex flex-col gap-1.5 pt-7 text-muted">
              {scene.earlier.map((a) => <li key={a.id} className="grid grid-cols-[3.25rem_minmax(0,1fr)] wrap-anywhere"><ClockTime iso={new Date(a.at).toISOString()} /><span className="line-clamp-2">{a.text}</span></li>)}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function Told({ item, run }: { item: ChatItem; run: RunSummary }) {
  if (item.kind === "handoff") return null;
  const i = run.personas.findIndex((p) => p.id === item.personaKey);
  const name = run.personas[i]?.name ?? "Someone";
  const tone = i < 0 ? undefined : toneOf(i);
  const time = <ClockTime iso={new Date(item.at).toISOString()} />;
  return (
    <li className="grid grid-cols-[18px_minmax(0,1fr)] gap-2.5">
      <Cursor tone={tone} className="mt-1 size-4" />
      <div className="min-w-0 wrap-anywhere">
        {item.kind === "message" ? (
          <div className="rounded-[4px_12px_12px_12px] px-3.5 py-2" style={{ background: tone?.tint ?? "var(--soft)" }}><p className="text-xs"><b className="font-semibold">{name}</b> {time}</p><p className="line-clamp-4">{item.text}</p></div>
        ) : item.kind === "finding" ? (
          <a href={`#${findingAnchor(item.findingKey)}`} className="group flex flex-col gap-1 rounded-[10px] bg-panel px-3.5 py-3 ring-1 ring-line">
            <b className="font-semibold group-hover:underline group-hover:underline-offset-4">{item.title}</b>
            <span className="text-xs text-muted">{name} {item.findingKind === "defect" ? "reported this" : "noted this"} at {time}.{item.findingKind === "defect" && ` ${CHECKED[run.findings.find((f) => f.key === item.findingKey)?.verdict ?? ""] ?? "A second try checks it."}`}</span>
          </a>
        ) : (
          <><p className="text-xs text-muted"><b className="font-semibold text-ink">{name}</b> {time}</p><p>{item.status === "reached" ? "Worked: " : item.status === "failed" ? "Did not work: " : "Left without an answer: "}{item.goal}</p></>
        )}
      </div>
    </li>
  );
}

function Progress({ run, view }: { run: RunSummary; view: View }) {
  const replays = run.jobs.filter((j) => j.kind === "replay");
  const tried = replays.filter((j) => j.status !== "queued" && j.status !== "leased").length;
  const row = "relative min-w-0 border-t-[3px] border-line pt-3";
  const bar = (tone: PersonTone, share: number) => <span aria-hidden className="absolute -top-[3px] left-0 h-[3px]" style={{ width: `${share * 100}%`, background: tone.bar }} />;
  return (
    <ul aria-label="How far each person is" className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3.5 px-1.5 pb-1">
      {view.personas.map((p, i) => {
        const total = p.goals.length;
        const worked = p.goals.filter((g) => g.status === "reached").length;
        const answered = p.goals.filter((g) => g.status !== null).length;
        const when = p.state === "waiting" ? (p.hadTurn ? "Waiting" : "Next") : p.state === "exploring" ? "Now" : p.state === "standby" ? "Standing by" : p.state === "failed" ? "Could not finish" : p.state === "cancelled" ? "Stopped" : "Done";
        return (
          <li key={p.id} className={row}>
            {bar(toneOf(i), total ? answered / total : 0)}
            <Person tone={toneOf(i)} name={p.name} />
            <p className="text-[14px] leading-[21px] text-muted">{when}, {p.state === "waiting" && !p.hadTurn ? `${total} ${total === 1 ? "goal" : "goals"}` : `${worked} of ${total} worked`}</p>
          </li>
        );
      })}
      {replays.length > 0 && (
        <li className={row}>
          {bar(SECOND_TRY, tried / replays.length)}
          <Person tone={SECOND_TRY} name="Second try" />
          <p className="text-[14px] leading-[21px] text-muted">{tried} of {replays.length} {replays.length === 1 ? "problem" : "problems"} tried again</p>
        </li>
      )}
    </ul>
  );
}

export function LiveStage({ run, view, now }: { run: RunSummary; view: View; now: number }) {
  const told = chatItems(run, now).filter((i) => i.kind !== "handoff").slice(-TOLD);
  return (
    <section aria-label="Live" className="stage rounded-stage p-2.5 max-sm:-mx-3 max-sm:rounded-2xl sm:p-4">
      <div className="grid gap-x-4 gap-y-5 wide:grid-cols-[minmax(0,1fr)_356px]">
        <Now scenes={scenesOf(run, view)} />
        <div className="px-2 py-1.5 wide:px-3 wide:pt-3">
          <h2 className="text-lg font-semibold">What happened so far</h2>
          {told.length === 0 ? <p className="mt-3 text-muted">Nothing yet. Goals, problems and messages show up here.</p> : <ol aria-live="polite" className="mt-4 flex flex-col gap-3.5">{told.map((item) => <Told key={`${item.kind}-${item.id}`} item={item} run={run} />)}</ol>}
        </div>
      </div>
      <Progress run={run} view={view} />
    </section>
  );
}
