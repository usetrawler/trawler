"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { pageTitle, secondaryButton, sectionTitle, tab, tabCount, tabRow, warnNote } from "../../../components/controls.ts";
import type { StageState } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { UNCLAIMED_RUN_MINUTES } from "../../../runs/run-clock.ts";
import { NOTHING_TO_TEST, runStatusLabel } from "../../../runs/status.ts";
import { RunBreadcrumb } from "../../../components/run-breadcrumb.tsx";
import { ConversationChat } from "./conversation-chat.tsx";
import { Story, type StoryFilter } from "./story.tsx";
import { findingNumbers, TimelineLanes } from "./timeline-lanes.tsx";
import { RunAgainButton, RunAgainError, useRunAgain } from "./run-again-button.tsx";
import { part, Group } from "./finding-row.tsx";
import { PeopleColumn, stepsOf } from "./people-column.tsx";
import { PullRequestPlan } from "./pull-request-plan.tsx";
import { CancelButton, JudgeAgainButton, NotABugButton, UndoNotABug } from "./run-actions.tsx";
import { RunMeta, RunDetails, RunCost } from "./run-details.tsx";
import { BotProtectionNotice, BrowserFailuresNotice } from "./run-notices.tsx";
import type { View, Data, ReportFinding, UnjudgedFinding, DismissedFinding, Moved } from "./run-types.ts";

const POLL_MS = 2000;

const STAGE_LABEL: Record<StageState, string> = { waiting: "Waiting", active: "In progress", done: "Done", skipped: "Skipped" };

function judgedText(report: View["report"], key: string): string {
  const sections: Array<[string, Array<{ key: string; title: string }>]> = [
    ["confirmed", report.confirmed], ["refuted", report.refuted], ["inconclusive", report.inconclusive], ["could not be judged", report.couldNotJudge], ["not judged", report.notJudged], ["kept as friction", report.friction], ["marked not a bug", report.dismissed],
  ];
  for (const [label, items] of sections) {
    const found = items.find((f) => f.key === key);
    if (found) return `${found.title}: ${label}.`;
  }
  return "";
}

function Stages({ stages }: { stages: View["stages"] }) {
  return (
    <ol aria-label="Stages" className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {stages.map((s, i) => (
        <li key={s.label} className={`flex items-center gap-2 ${s.state === "active" ? "font-medium text-ink" : s.state === "done" ? "text-ink" : "text-muted"}`}>
          {i > 0 && <span aria-hidden className="mr-1 h-px w-5 bg-line" />}
          {s.state === "done" && <span aria-hidden>✓</span>}
          {s.state === "active" && <span aria-hidden className="size-2 rounded-full bg-ok motion-safe:animate-pulse" />}
          <span className={s.state === "skipped" ? "line-through" : undefined}>{s.label}</span>
          <span className="sr-only">: {STAGE_LABEL[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

function stableNow(run: RunSummary): number {
  const times = [run.createdAt, run.startedAt, run.finishedAt, ...run.jobs.flatMap((j) => [j.started_at, j.finished_at]), ...run.marks.map((m) => m.at)];
  return Math.max(...times.filter((t) => t !== null).map((t) => new Date(t).getTime()));
}

const PANELS = [["findings", "Findings"], ["timeline", "Timeline"], ["details", "Details"]] as const;
type Panel = (typeof PANELS)[number][0];

export function panelForHash(hash: string, unaddressed: Panel): Panel {
  if (hash === "#findings" || hash.startsWith("#finding-")) return "findings";
  if (hash === "#timeline" || hash === "#pr-plan" || hash === "#goals" || hash === "#activity" || hash === "#conversation" || hash.startsWith("#trail-") || hash.startsWith("#message-")) return "timeline";
  if (hash === "#details") return "details";
  return unaddressed;
}

export function RunLive({ initial, closedBeta, project, ciOnly = false, startedBy = null }: { initial: Data; closedBeta?: string; project?: { id: string; name: string }; ciOnly?: boolean; startedBy?: string | null }) {
  const [data, setData] = useState(initial);
  const [stale, setStale] = useState(false);
  const [gone, setGone] = useState(false);
  const latest = useRef(0);
  const { run, view } = data;

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await fetch(`/api/runs/${run.id}`, { cache: "no-store" });
      if (res.status === 401) return window.location.assign("/sign-in");
      if (res.status === 404) return setGone(true);
      if (!res.ok) throw new Error(String(res.status));
      const next = (await res.json()) as Data;
      if (request !== latest.current) return;
      setData(next);
      setStale(false);
    } catch {
      if (request === latest.current) setStale(true);
    }
  }, [run.id]);

  const polling = view.refreshes || stale;
  useEffect(() => {
    if (!polling || gone) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [polling, gone, refresh]);

  const judging = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const startPanel: Panel = initial.view.live ? "timeline" : "findings";
  const [panel, setPanel] = useState<Panel>(startPanel);
  const [storyFilter, setStoryFilter] = useState<StoryFilter>("everyone");
  const [now, setNow] = useState(() => stableNow(initial.run));
  const focused = useCallback(() => setFocusKey(null), []);
  const again = useRunAgain();
  const moved = useCallback<Moved>(async (key, text) => {
    await refresh();
    setReveal(true);
    setFocusKey(key);
    setAnnouncement((a) => ({ text, n: a.n + 1 }));
  }, [refresh]);
  useEffect(() => {
    const now = new Set(view.report.couldNotJudge.filter((f) => f.action === "judging").map((f) => f.key));
    const finished = [...judging.current].filter((k) => !now.has(k));
    judging.current = now;
    if (finished.length === 0) return;
    setAnnouncement((a) => ({ text: finished.map((k) => judgedText(view.report, k)).join(" "), n: a.n + 1 }));
    if (document.activeElement !== document.body) return;
    setReveal(false);
    setFocusKey(finished[0]!);
  }, [view.report]);
  useEffect(() => {
    setNow(Date.now());
    if (!view.live) return;
    const timer = setInterval(() => setNow(Date.now()), POLL_MS);
    return () => clearInterval(timer);
  }, [view.live]);
  useEffect(() => {
    const syncPanel = () => {
      const hash = window.location.hash;
      const next = panelForHash(hash, startPanel);
      if (next !== panel) return setPanel(next);
      if (hash.startsWith("#trail-")) {
        try {
          setStoryFilter({ person: decodeURIComponent(hash.slice("#trail-".length)) });
        } catch {
          return;
        }
      }
      if (!/^#(?:finding-|trail-|message-|pr-plan$|conversation$)/.test(hash)) return;
      const addressed = document.getElementById(hash.slice(1));
      if (!addressed) return;
      const { top, bottom } = addressed.getBoundingClientRect();
      if (top > 0 || bottom <= 0) addressed.scrollIntoView();
    };
    syncPanel();
    window.addEventListener("hashchange", syncPanel);
    window.addEventListener("popstate", syncPanel);
    return () => {
      window.removeEventListener("hashchange", syncPanel);
      window.removeEventListener("popstate", syncPanel);
    };
  }, [panel, startPanel]);
  const openPanel = (next: Panel) => {
    if (next === panel) return;
    window.history.pushState(window.history.state, "", `#${next}`);
    setPanel(next);
  };

  const host = URL.canParse(run.target) ? new URL(run.target).host : run.target;
  const { report } = view;
  const dismiss = view.live ? undefined : (f: ReportFinding) => <NotABugButton runId={run.id} findingKey={f.key} title={f.title} working={view.refreshes} onDone={moved} onRefused={refresh} />;
  const when = view.live ? run.createdAt : run.finishedAt ?? run.createdAt;
  const subject = run.pullRequest?.title?.trim();
  const skipped = run.cancelReason === "nothing_to_test";
  const numbers = findingNumbers(run.marks);
  const totalFindings = report.confirmed.length + report.couldNotJudge.length + report.inconclusive.length + report.notJudged.length + report.refuted.length + report.friction.length + report.dismissed.length;
  const nothingReported = !view.live && totalFindings === 0 && view.goalsTotal > 0;
  const showPerson = (person: string) => {
    openPanel("timeline");
    setStoryFilter({ person });
    requestAnimationFrame(() => document.getElementById("story")?.scrollIntoView({ block: "start" }));
  };
  return (
    <div className="flex flex-col">
      <RunBreadcrumb project={project} number={run.number} plan={run.savedPlan?.name ?? run.planName} fromPullRequest={Boolean(run.pullRequest?.number)} />
      <header>
        <div className="flex flex-col items-start gap-4 md:flex-row md:justify-between md:gap-6">
          <h1 className={`min-w-0 ${pageTitle}`}>{view.headline}</h1>
          {!view.live && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <a href={`/runs/new?project=${run.projectId}${run.savedPlan && !run.prPlan ? `&plan=${run.savedPlan.id}` : ""}`} className={secondaryButton}>{ciOnly ? "Run from CI" : "Start run"}</a>
              {!closedBeta && run.execution !== "own" && <RunAgainButton runId={run.id} again={again} />}
            </div>
          )}
        </div>
        <div className="min-w-0">
          {subject && <p className="mt-1 break-words text-ink">{subject}</p>}
          {skipped && <p className="mt-2 max-w-2xl text-muted">{run.prPlan?.note ?? NOTHING_TO_TEST}</p>}
          <RunMeta run={run} view={view} host={host} when={new Date(when)} />
          <p role="status" aria-live="polite" className="text-sm text-warn">
            {(gone || stale) && <span className="mt-2 block">{gone ? "This run is no longer available." : "Lost contact with Trawler. Retrying…"}</span>}
            <span className="sr-only">{runStatusLabel(run.status)}. {view.headline} <span key={announcement.n}>{announcement.text}</span></span>
          </p>
        </div>
      </header>
      {!view.live && again.error && <div className="mt-3 flex wide:justify-end"><RunAgainError again={again} /></div>}
      {!view.live && closedBeta && run.execution !== "own" && <p className={`mt-3 max-w-md self-end max-wide:self-start ${warnNote}`}>{closedBeta}</p>}
      {run.status === "queued" && <p className="mt-2 text-sm text-muted">Most runs start within a minute. If no runner picks this one up within {UNCLAIMED_RUN_MINUTES} minutes, Trawler stops it and says so here.</p>}
      {view.live && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <RunCost run={run} live />
          <CancelButton runId={run.id} onDone={refresh} />
        </div>
      )}
      {run.botProtection && <BotProtectionNotice met={run.botProtection} />}
      {run.browserFailures.length > 0 && <BrowserFailuresNotice failures={run.browserFailures} />}
      <nav aria-label="Run report" hidden={skipped} className={`mt-6 ${tabRow}`}>
        {PANELS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={panel === key} aria-controls={`run-${key}`} onClick={() => openPanel(key)}
            className={tab(panel === key)}>
            {name}{key === "findings" && totalFindings > 0 && <span className={tabCount}>{totalFindings}</span>}
          </button>
        ))}
      </nav>
      <div id="run-findings" hidden={skipped || panel !== "findings"} className="pt-6">
        {nothingReported ? (
          <PeopleColumn view={view} steps={stepsOf(run)} title="What was checked" intro={run.status === "failed" ? "The run ended before anyone could report a defect, so it says nothing about the product." : "Nobody reported a defect. Open a person to see what they typed, clicked and got back."} onShow={showPerson} />
        ) : (
        <div className="flex min-w-0 flex-col gap-10">
          <Group title="Confirmed" hint="Reproduced independently: a fresh agent followed the steps without seeing the report, and the judge agreed. Fix these." runNumber={run.number} numbers={numbers} openFirst={!view.live}
            issueStatus={() => "Confirmed: reproduced independently"} empty={view.live ? "Nothing confirmed yet." : "No defect was confirmed."} focusKey={focusKey} reveal={reveal} onFocused={focused}
            parts={[part({ items: report.confirmed, mark: "✓ Reproduced", dismiss })]} />
          <Group title="Unverified" hint="Reported, but the replay and the judge did not settle it. Judge again where it is offered, or read the timeline and decide." runNumber={run.number} numbers={numbers}
            issueStatus={(tag) => `Unverified (${(tag ?? "").toLowerCase()})`} focusKey={focusKey} reveal={reveal} onFocused={focused}
            parts={[
              part<UnjudgedFinding>({ items: report.couldNotJudge, tag: "Could not be judged", note: true, detail: (f) => (f.action === "judging" ? undefined : f.reason), dismiss, action: (f) =>
                f.action === "judge_again" && closedBeta ? <p className="text-sm text-muted">{closedBeta}</p>
                : f.action === "judge_again" || f.action === "judging" ? <JudgeAgainButton runId={run.id} findingKey={f.key} judging={f.action === "judging"} onDone={refresh} />
                : f.action === "after_run" ? <p className="text-sm text-muted">You can judge it again after the run, if its cap has room left.</p>
                : <p className="text-sm text-muted">This run has spent its cap, so it cannot be judged again.</p> }),
              part({ items: report.inconclusive, tag: "Inconclusive", dismiss }),
              part<UnjudgedFinding>({ items: report.notJudged as UnjudgedFinding[], tag: "Not judged", note: true, detail: (f) => f.reason, dismiss }),
            ]} />
          <Group title="Rough edges" hint="Not broken, but slowed someone down. These are not replayed." runNumber={run.number} numbers={numbers}
            issueStatus={() => "Rough edge (not replayed)"} focusKey={focusKey} reveal={reveal} onFocused={focused}
            parts={[part({ items: report.friction, dismiss })]} />
          <Group title="Ruled out" hint="The replay did not see the problem, or your team marked it not a bug. Later runs of this project are told, with the reason." runNumber={run.number} numbers={numbers}
            issueStatus={(tag) => (tag ?? "Ruled out")} focusKey={focusKey} reveal={reveal} onFocused={focused}
            parts={[
              part({ items: report.refuted, tag: "Refuted", dismiss }),
              part<DismissedFinding>({ items: report.dismissed, tag: "Not a bug", action: (f) => <UndoNotABug runId={run.id} f={f} onDone={moved} onRefused={refresh} /> }),
            ]} />
        </div>
        )}
      </div>
      <div id="run-timeline" hidden={skipped || panel !== "timeline"} className="pt-6">
        {!skipped && <PullRequestPlan run={run} live={view.live} />}
        {view.live && <Stages stages={view.stages} />}
        <TimelineLanes run={run} live={view.live} now={now} />
        <div className={`mt-10 grid gap-12 ${run.conversation ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
          {run.conversation && <ConversationChat run={run} live={view.live} now={now} />}
          <div className="flex min-w-0 flex-col gap-8">
            <PeopleColumn view={view} steps={stepsOf(run)} onShow={showPerson} />
            {view.live && run.activity.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className={sectionTitle}>Latest activity</h2>
                <ul className="grid gap-1 text-sm">
                  {run.activity.map((a) => (
                    <li key={a.id} className="wrap-anywhere"><span className="text-muted">{run.personas.find((p) => p.id === a.personaKey)?.name ?? (a.kind === "judge" ? "Judge" : "Replay")}: </span>{a.text}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
        {view.live && <p className="mt-4 text-sm text-muted">Safe to leave. The run keeps going in the background.</p>}
        <div className="mt-12"><Story run={run} live={view.live} pulse={data} active={panel === "timeline"} filter={storyFilter} onFilter={setStoryFilter} /></div>
      </div>
      <div id="run-details" hidden={!skipped && panel !== "details"} className={skipped ? "pt-8" : "pt-6"}>
        <RunDetails run={run} live={view.live} startedBy={startedBy} />
      </div>
    </div>
  );
}
