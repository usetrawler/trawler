"use client";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { area, dangerButton, primaryButton, secondaryButton } from "../../../components/controls.ts";
import { findingAnchor } from "../../../runs/finding-anchor.ts";
import { runPath, runTitle } from "../../../runs/status.ts";
import { LocalTime } from "../../../components/local-time.tsx";
import { updatedSinceOpened } from "../../../components/updated-since-opened.ts";
import { cancelRunAction, dismissFindingAction, judgeAgainAction, undoDismissalAction } from "./actions.ts";
import { findingMarkdown } from "../../../runs/finding-markdown.ts";
import type { ReportFinding, DismissedFinding, Changed } from "./run-types.ts";

type Outcome = { error?: string; why?: "reason" | "settled" | "other" };
const COPY_WAIT_MS = 3000;

export function CancelButton({ runId, onDone }: { runId: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const stop = async () => {
    try {
      return (await cancelRunAction(runId)) ? null : "The run could not be stopped. Try again.";
    } catch (err) {
      return unstable_isUnrecognizedActionError(err) ? updatedSinceOpened("Reload the page to stop the run.") : "The run could not be stopped. Try again.";
    }
  };
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={secondaryButton}>Stop run</button>;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted">Stop now? What was found so far is kept.</span>
      <button type="button" disabled={pending} onClick={() => { setFailed(null); start(async () => { setFailed(await stop()); onDone(); }); }} className={dangerButton}>
        {pending ? "Stopping…" : "Stop"}
      </button>
      <button type="button" onClick={() => setAsking(false)} className="min-h-11 px-2 text-muted">Keep running</button>
      {failed && <span role="alert" className="text-bad">{failed}</span>}
    </div>
  );
}

export function JudgeAgainButton({ runId, findingKey, judging, onDone }: { runId: string; findingKey: string; judging: boolean; onDone: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hint = useId();
  const busy = pending || judging;
  useEffect(() => {
    if (judging) setError(null);
  }, [judging]);
  const judge = () => {
    if (busy) return;
    setError(null);
    start(async () => {
      const result = await judgeAgainAction(runId, findingKey).catch((err) => ({ error: unstable_isUnrecognizedActionError(err) ? updatedSinceOpened("Reload the page to check it again.") : "The check could not be started. Try again." }));
      setError(result.error ?? null);
      await onDone();
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" aria-disabled={busy} aria-describedby={hint} onClick={judge} className={secondaryButton}>
        {judging ? "Checking again…" : pending ? "Starting…" : "Check again"}
      </button>
      <span id={hint} className="text-muted">Compares both tries once more, without opening a browser. It is paid from what is left of this run's spending limit.</span>
      <span role="status" className="sr-only">{judging ? "Checking again. The report updates when it is done." : ""}</span>
      {error && <span role="alert" className="text-bad">{error}</span>}
    </div>
  );
}

export function NotABugButton({ runId, findingKey, title, working, onDone, onRefused }: { runId: string; findingKey: string; title: string; working: boolean } & Changed) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<Outcome | null>(null);
  const [pending, start] = useTransition();
  const field = useId();
  const hint = useId();
  const problem = useId();
  const opener = useRef<HTMLButtonElement & HTMLParagraphElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (asking || !cancelled.current) return;
    cancelled.current = false;
    opener.current?.focus();
  }, [asking]);
  if (!asking && working) return <p ref={opener} tabIndex={-1} className="text-sm text-muted outline-none">You can mark it not a bug once Trawler has finished working on this run.</p>;
  if (!asking) return <button ref={opener} type="button" onClick={() => setAsking(true)} className={`${secondaryButton} w-max`}>Not a bug</button>;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (!reason.trim()) return setError({ error: "Say why it is not a bug.", why: "reason" });
    setError(null);
    start(async () => {
      const result: Outcome = await dismissFindingAction(runId, findingKey, reason).catch((err) => ({ error: unstable_isUnrecognizedActionError(err) ? updatedSinceOpened("Reload the page to mark it not a bug.") : "It could not be marked not a bug. Try again." }));
      if (result.error && result.why === "settled") return onDone(findingKey, `${title}: ${result.error}`);
      if (result.error) {
        setError(result);
        return onRefused();
      }
      await onDone(findingKey, `${title}: marked not a bug.`);
    });
  };
  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-2 text-sm">
      <label htmlFor={field}>Why is it not a bug?</label>
      <textarea id={field} autoFocus maxLength={500} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby={error ? `${hint} ${problem}` : hint} aria-invalid={error?.why === "reason" ? true : undefined} className={`${area} w-full resize-y`} />
      <p id={hint} className="text-muted">The people in later runs of this project are told, with your reason, and asked not to report it again.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" aria-disabled={pending || undefined} className={secondaryButton}>{pending ? "Saving…" : "Mark as not a bug"}</button>
        <button type="button" onClick={() => { cancelled.current = true; setAsking(false); setError(null); }} className="min-h-11 px-2 text-muted hover:text-ink">Cancel</button>
        {error && <span id={problem} role="alert" className="text-bad">{error.error}</span>}
      </div>
    </form>
  );
}

export function UndoNotABug({ runId, f, onDone, onRefused }: { runId: string; f: DismissedFinding } & Changed) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const undo = () => {
    if (pending) return;
    setError(null);
    start(async () => {
      const result: Outcome = await undoDismissalAction(runId, f.key).catch((err) => ({ error: unstable_isUnrecognizedActionError(err) ? updatedSinceOpened("Reload the page to undo it.") : "It could not be undone. Try again." }));
      if (result.error && result.why === "settled") return onDone(f.key, `${f.title}: ${result.error}`);
      if (result.error) {
        setError(result.error);
        return onRefused();
      }
      await onDone(f.key, `${f.title}: no longer marked not a bug.`);
    });
  };
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="break-words"><span className="text-muted">Not a bug, because: </span>{f.dismissal.reason}</p>
      <div className="flex flex-wrap items-center gap-3">
        {f.dismissal.matched ? (
          <span className="min-w-0 wrap-anywhere text-muted">Marked by Trawler: it matches a finding marked not a bug in <a href={`${runPath(f.dismissal.matched.runNumber)}#${findingAnchor(f.dismissal.matched.findingKey)}`} className="underline underline-offset-4 hover:text-ink">{runTitle(f.dismissal.matched.runNumber)}</a>.</span>
        ) : (
          <span className="min-w-0 wrap-anywhere text-muted">Marked by {f.dismissal.by ?? "a former member"} on <LocalTime iso={new Date(f.dismissal.at).toISOString()} />.</span>
        )}
        <button type="button" aria-disabled={pending || undefined} onClick={undo} className={secondaryButton}>{pending ? "Undoing…" : "Undo"}<span className="sr-only">: {f.title}</span></button>
        {error && <span role="alert" className="text-bad">{error}</span>}
      </div>
    </div>
  );
}

export function CopyIssue({ f, status, runNumber, primary = false }: { f: ReportFinding; status: string; runNumber: number; primary?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [markdown, setMarkdown] = useState("");
  const copy = () => {
    const origin = window.location.origin;
    const text = findingMarkdown(f, { status, runTitle: runTitle(runNumber), runUrl: `${origin}${runPath(runNumber)}#${findingAnchor(f.key)}`, origin });
    setMarkdown(text);
    let written: Promise<void> | undefined;
    try {
      written = navigator.clipboard?.writeText(text);
    } catch {
      written = undefined;
    }
    if (!written) return setState("failed");
    const tooLong = new Promise<never>((_, refuse) => setTimeout(() => refuse(new Error("timed out")), COPY_WAIT_MS));
    Promise.race([written, tooLong]).then(() => setState("copied"), () => setState("failed"));
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={copy} className={primary ? primaryButton : secondaryButton}>Copy as issue</button>
        <span role="status" className="text-sm text-muted">{state === "copied" ? "Copied as Markdown, with the steps and links back to this run." : ""}</span>
      </div>
      {state === "failed" && (
        <>
          <p role="alert" className="text-sm text-bad">The browser did not let Trawler copy. Select the text below and copy it yourself.</p>
          <textarea aria-label={`Issue text for ${f.title}`} readOnly rows={8} value={markdown} onFocus={(e) => e.currentTarget.select()} className={`${area} w-full font-mono text-xs`} />
        </>
      )}
    </div>
  );
}
