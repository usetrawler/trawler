"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { display, lead, secondaryButton, sectionTitle, tab, tabRow, warnNote } from "../../../components/controls.ts";
import type { StageState } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { runStatusLabel } from "../../../runs/status.ts";
import { RunBreadcrumb } from "../../../components/run-breadcrumb.tsx";
import { ConversationChat } from "./conversation-chat.tsx";
import { Group, part } from "./finding-row.tsx";
import { PeopleColumn, stepsOf } from "./people-column.tsx";
import { toneOf } from "./person-tones.ts";
import { PullRequestPlan } from "./pull-request-plan.tsx";
import { CancelButton, JudgeAgainButton, NotABugButton, UndoNotABug } from "./run-actions.tsx";
import { RunAgainButton, RunAgainError, useRunAgain } from "./run-again-button.tsx";
import { RunDetails, RunFacts } from "./run-details.tsx";
import { RunFailed } from "./run-failed.tsx";
import { BotProtectionNotice, BrowserFailuresNotice } from "./run-notices.tsx";
import type { Data, DismissedFinding, Moved, ReportFinding, UnjudgedFinding, View } from "./run-types.ts";
import { Story, type StoryFilter } from "./story.tsx";
import { TimelineLanes } from "./timeline-lanes.tsx";
import { verdictOf } from "./verdict.ts";

const POLL_MS = 2000;

const STAGE_LABEL: Record<StageState, string> = { waiting: "Waiting", active: "In progress", done: "Done", skipped: "Skipped" };

function judgedText(report: View["report"], key: string): string {
  const sections: Array<[string, Array<{ key: string; title: string }>]> = [
    ["confirmed", report.confirmed], ["ruled out", report.refuted], ["not settled", [...report.inconclusive, ...report.couldNotJudge, ...report.notJudged]], ["kept as a rough edge", report.friction], ["marked not a bug", report.dismissed],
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

const PANELS = [["findings", "Report"], ["timeline", "What they did"], ["details", "Setup"]] as const;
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
  const subject = run.pullRequest?.title?.trim();
  const skipped = run.cancelReason === "nothing_to_test";
  const totalFindings = report.confirmed.length + report.couldNotJudge.length + report.inconclusive.length + report.notJudged.length + report.refuted.length + report.friction.length + report.dismissed.length;
  const verdict = verdictOf(run, view, project?.name ?? host);
  const failedEmpty = run.status === "failed" && totalFindings === 0;
  const showPerson = (person: string) => {
    openPanel("timeline");
    setStoryFilter({ person });
    requestAnimationFrame(() => document.getElementById("story")?.scrollIntoView({ block: "start" }));
  };
  const tones = new Map(run.personas.map((p, i) => [p.id, toneOf(i)]));
  const known = new Set(initial.view.report.confirmed.map((f) => f.key));
  const group = { host, tones, runNumber: run.number, focusKey, reveal, onFocused: focused };
  const canRunAgain = !closedBeta && run.execution !== "own";
  const startAgain = canRunAgain
    ? <RunAgainButton runId={run.id} again={again} primary={failedEmpty} />
    : <a href={`/runs/new?project=${run.projectId}${run.savedPlan && !run.prPlan ? `&plan=${run.savedPlan.id}` : ""}`} className={secondaryButton}>{ciOnly ? "Run from CI" : "Start run"}</a>;
  const refusal = (
    <>
      {again.error && <RunAgainError again={again} />}
      {closedBeta && run.execution !== "own" && <p className={`max-w-md ${warnNote}`}>{closedBeta}</p>}
    </>
  );
  return (
    <div className="flex flex-col">
      <RunBreadcrumb project={project} number={run.number} plan={run.savedPlan?.name ?? run.planName} fromPullRequest={Boolean(run.pullRequest?.number)} />
      <header>
        <div className="grid items-start gap-x-10 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <h1 className={display}>{verdict.headline}</h1>
            {verdict.lead && <p className={`mt-3.5 ${lead}`}>{verdict.lead}</p>}
            {subject && <p className="mt-2 max-w-[62ch] wrap-anywhere">{subject}</p>}
          </div>
          {view.live ? <div className="md:pt-1.5"><CancelButton runId={run.id} onDone={refresh} /></div> : !failedEmpty && <div className="flex flex-wrap gap-2.5 md:pt-1.5">{startAgain}</div>}
        </div>
        <RunFacts run={run} view={view} host={host} />
        <p role="status" aria-live="polite" className="text-warn">
          {(gone || stale) && <span className="mt-2 block">{gone ? "This run is no longer available." : "Lost contact with Trawler. Retrying…"}</span>}
          <span className="sr-only">{runStatusLabel(run.status)}. {verdict.headline}. <span key={announcement.n}>{announcement.text}</span></span>
        </p>
      </header>
      {!view.live && !failedEmpty && (again.error || closedBeta) && <div className="mt-4 flex flex-col items-start gap-3">{refusal}</div>}
      {run.botProtection && <BotProtectionNotice met={run.botProtection} />}
      {run.browserFailures.length > 0 && <BrowserFailuresNotice failures={run.browserFailures} />}
      <nav aria-label="Run report" hidden={skipped} className={`mt-7 ${tabRow}`}>
        {PANELS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={panel === key} aria-controls={`run-${key}`} onClick={() => openPanel(key)} className={tab(panel === key)}>{name}</button>
        ))}
      </nav>
      <div id="run-findings" hidden={skipped || panel !== "findings"} className="pt-7">
        {failedEmpty ? <RunFailed run={run} view={view} host={host} headline={verdict.headline} actions={<>{startAgain}{refusal}</>} />
        : totalFindings === 0 && !view.live && view.goalsTotal > 0 ? <PeopleColumn view={view} steps={stepsOf(run)} title="What they tried, and what they saw" onShow={showPerson} wide />
        : totalFindings === 0 ? <p className="text-muted">{view.live ? "Nobody has reported anything yet." : "Nobody reported anything."}</p>
        : (
          <div className="[&>section:first-child]:mt-0">
            <Group {...group} title="Confirmed" lead openFirst={!view.live} fresh={(key) => !known.has(key)} issueStatus={() => "Confirmed: a second try saw it too"} parts={[part({ items: report.confirmed, dismiss })]} />
            <Group {...group} title="Not settled" hint="The second try could not tell. Check again where it is offered, or decide yourself." issueStatus={() => "Not settled"} parts={[
              part<UnjudgedFinding>({ items: report.couldNotJudge, note: (f) => f.reason, detail: (f) => (f.action === "judging" ? undefined : f.reason), dismiss, action: (f) =>
                f.action === "judge_again" && closedBeta ? <p className="text-muted">{closedBeta}</p>
                : f.action === "judge_again" || f.action === "judging" ? <JudgeAgainButton runId={run.id} findingKey={f.key} judging={f.action === "judging"} onDone={refresh} />
                : f.action === "after_run" ? <p className="text-muted">You can check it again after the run, if its spending limit has room left.</p>
                : <p className="text-muted">This run has reached its spending limit, so it cannot be checked again.</p> }),
              part({ items: report.inconclusive, note: () => "The second try could not tell.", dismiss }),
              part<UnjudgedFinding>({ items: report.notJudged as UnjudgedFinding[], note: (f) => f.reason, detail: (f) => f.reason, dismiss }),
            ]} />
            <Group {...group} title="Rough edges" hint="Not broken, but it slowed someone down." issueStatus={() => "Rough edge, not tried a second time"} parts={[part({ items: report.friction, note: (f) => f.observed, dismiss })]} />
            <Group {...group} title="Ruled out" hint="Nothing to fix. The next run is told why." issueStatus={(tag) => tag ?? "Ruled out"} parts={[
              part({ items: report.refuted, settled: true, note: (f) => { const saw = (f.replay as { observed?: string } | null)?.observed; return saw ? `Second try did the same steps and saw: ${saw}` : "Second try did the same steps and did not see it."; }, dismiss }),
              part<DismissedFinding>({ items: report.dismissed, tag: "Not a bug", settled: true, action: (f) => <UndoNotABug runId={run.id} f={f} onDone={moved} onRefused={refresh} /> }),
            ]} />
          </div>
        )}
      </div>
      <div id="run-timeline" hidden={skipped || panel !== "timeline"} className="pt-7">
        {!skipped && <PullRequestPlan run={run} live={view.live} />}
        {view.live && <Stages stages={view.stages} />}
        <TimelineLanes run={run} live={view.live} now={now} />
        <div className={`mt-10 grid gap-12 ${run.conversation ? "lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-14" : ""}`}>
          {run.conversation && <ConversationChat run={run} live={view.live} now={now} />}
          <div className="flex min-w-0 flex-col gap-9">
            <PeopleColumn view={view} steps={stepsOf(run)} title={view.live ? "Right now" : "Who did what"} onShow={showPerson} wide={!run.conversation} />
            {view.live && run.activity.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className={sectionTitle}>Latest activity</h2>
                <ul className="grid gap-1">
                  {run.activity.map((a) => (
                    <li key={a.id} className="wrap-anywhere"><span className="text-muted">{run.personas.find((p) => p.id === a.personaKey)?.name ?? "Second try"}: </span>{a.text}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
        <div className="mt-12"><Story run={run} live={view.live} pulse={data} active={panel === "timeline"} filter={storyFilter} onFilter={setStoryFilter} /></div>
      </div>
      <div id="run-details" hidden={!skipped && panel !== "details"} className="pt-7">
        <RunDetails run={run} live={view.live} startedBy={startedBy} />
      </div>
    </div>
  );
}
