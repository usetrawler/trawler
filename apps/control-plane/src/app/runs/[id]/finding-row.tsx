"use client";
import { Severity } from "../../../components/severity.tsx";
import { useEffect, useId, useRef } from "react";
import { sectionTitle } from "../../../components/controls.ts";
import { Icon } from "../../../components/icon.tsx";
import { findingAnchor } from "../../../runs/finding-anchor.ts";
import { FindingScreenshots } from "./finding-screenshots.tsx";
import { CopyIssue } from "./run-actions.tsx";
import type { ReportFinding } from "./run-types.ts";

const label = "text-xs";

export function FindingRow({ f, n, mark, tag, note, detail, action, dismiss, copy, autoOpen, focus, reveal, onFocused }: { f: ReportFinding; n?: number; mark?: string; tag?: string; note?: string; detail?: string; action?: React.ReactNode; dismiss?: React.ReactNode; copy?: React.ReactNode; autoOpen?: boolean; focus?: boolean; reveal?: boolean; onFocused?: () => void }) {
  const replay = f.replay as { observed: string } | null;
  const summary = useRef<HTMLElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const anchor = findingAnchor(f.key);
  useEffect(() => {
    if (!focus) return;
    summary.current?.focus({ preventScroll: true });
    if (reveal) summary.current?.scrollIntoView({ block: "nearest" });
    onFocused?.();
  }, [focus, reveal, onFocused]);
  useEffect(() => {
    const openWhenAddressed = () => {
      if (window.location.hash === `#${anchor}` && details.current) details.current.open = true;
    };
    openWhenAddressed();
    window.addEventListener("hashchange", openWhenAddressed);
    return () => window.removeEventListener("hashchange", openWhenAddressed);
  }, [anchor]);
  useEffect(() => {
    if (!autoOpen || !details.current || details.current.open || window.location.hash.startsWith("#finding-")) return;
    details.current.dataset.opened = "auto";
    details.current.open = true;
  }, [autoOpen]);
  const address = () => {
    if (window.location.hash !== `#${anchor}`) window.history.replaceState(null, "", `#${anchor}`);
  };
  const keepInAddress = (event: { currentTarget: { open: boolean; dataset?: DOMStringMap } }) => {
    if (event.currentTarget.dataset?.opened === "auto") {
      delete event.currentTarget.dataset.opened;
      return;
    }
    if (event.currentTarget.open) address();
    else if (window.location.hash === `#${anchor}`) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#findings`);
  };
  return (
    <li id={anchor}>
      <details ref={details} onToggle={keepInAddress} className="group">
        <summary ref={summary} className="grid cursor-pointer list-none grid-cols-[84px_minmax(0,1fr)_auto_16px] items-start gap-4 py-4 hover:bg-soft max-md:grid-cols-1 max-md:gap-2 [&::-webkit-details-marker]:hidden">
          <span className="pt-0.5"><Severity severity={f.severity} /></span>
          <span className="min-w-0">
            <strong className="block text-base leading-snug font-medium break-words">{f.title}</strong>
            <small className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm break-words text-muted">
              <span className="inline-flex items-center gap-2">{n !== undefined && <><span aria-hidden className="grid h-5 min-w-5 place-items-center rounded border border-line px-1 text-xs text-ink tabular-nums">{n}</span><span className="sr-only">Finding {n} on the timeline, by </span></>}{[...new Set([f.personaName, ...f.sameReports.map((other) => other.personaName)])].join(", ")}</span>
              {tag && <span className="rounded border border-line px-1.5 text-xs text-ink">{tag}</span>}
            </small>
            <span className="mt-1 line-clamp-2 text-sm break-words text-muted group-open:hidden">{note ?? f.observed}</span>
          </span>
          <span className="pt-1 text-sm text-ok max-md:empty:hidden">{mark}</span>
          <span aria-hidden className="pt-1.5 text-muted transition-transform group-open:rotate-180 max-md:hidden"><Icon name="chevron" /></span>
        </summary>
        <div className="flex flex-col gap-4 pt-1 pb-5 text-sm wrap-anywhere md:pl-[100px]">
          {(copy || dismiss) && <div className="flex flex-wrap items-start gap-3">{copy}{dismiss && <div className="min-w-0 has-[form]:basis-full">{dismiss}</div>}</div>}
          <p className="text-sm">{f.sameReports.length > 0 ? <><strong>{f.personaName}</strong><span className="text-muted">, while trying to: </span></> : <span className="text-muted">While trying to: </span>}{f.goalText}</p>
          {f.replayedAsDefect && <p className="text-sm text-muted">{f.personaName} filed this as friction on a goal they did not reach, so Trawler replayed it too.</p>}
          <p><span className="text-muted">What happened: </span>{f.observed}</p>
          {detail && <p className="break-words"><span className="text-muted">Why it was not judged: </span>{detail}</p>}
          <div>
            <p className="mb-1 font-medium">Steps</p>
            <ol className="list-decimal pl-5 break-words">{f.reproduction.map((step, i) => <li key={i}>{step}</li>)}</ol>
          </div>
          {f.page && f.page !== "/" && <p className="break-words"><span className="text-muted">Page: </span><span className="font-mono text-xs">{f.page}</span></p>}
          <FindingScreenshots title={f.title} screenshots={f.screenshots} onOpen={address} />
          {replay?.observed && <p><span className="text-muted">What the replay saw: </span>{replay.observed}</p>}
          {f.quote && (
            <figure className="flex flex-col gap-1 pl-3">
              <figcaption className={`${label} text-muted`}>In {f.personaName}&apos;s words</figcaption>
              <blockquote className="break-words italic">“{f.quote}”</blockquote>
            </figure>
          )}
          {f.sameReports.length > 0 && (
            <div className="flex flex-col gap-3 border-t border-line pt-3">
              <p className={`${label} text-muted`}>Also reported by {[...new Set(f.sameReports.map((other) => (other.personaName === f.personaName ? `${other.personaName} again` : other.personaName)))].join(", ")}</p>
              {f.sameReports.map((other) => (
                <div key={other.key} className="flex flex-col gap-1">
                  <p><strong>{other.personaName}</strong><span className="text-muted">, while trying to: </span>{other.goalText}</p>
                  <p className="break-words"><span className="text-muted">Reported as: </span>{other.title}</p>
                  {other.page && other.page !== "/" && <p className="break-words"><span className="text-muted">Page: </span><span className="font-mono text-xs">{other.page}</span></p>}
                  <p className="break-words"><span className="text-muted">What they saw: </span>{other.observed}</p>
                  {other.quote && <p className="break-words italic"><span className="not-italic text-muted">In {other.personaName}&apos;s words: </span>“{other.quote}”</p>}
                  <p className="text-muted">Steps</p>
                  <ol className="list-decimal pl-5 break-words">{other.reproduction.map((step, i) => <li key={i}>{step}</li>)}</ol>
                  <FindingScreenshots title={other.title} screenshots={other.screenshots} onOpen={address} />
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
      {action && <div className="pb-4 md:pl-[100px]">{action}</div>}
    </li>
  );
}

type Part<T extends ReportFinding> = { items: T[]; tag?: string; mark?: string; note?: boolean; detail?: (f: T) => string | undefined; action?: (f: T) => React.ReactNode; dismiss?: (f: T) => React.ReactNode };
export const part = <T extends ReportFinding>(p: Part<T>) => p as unknown as Part<ReportFinding & { reason?: string }>;

export function Group({ title, hint, parts, empty, issueStatus, runNumber, numbers, openFirst, focusKey, reveal, onFocused }: { title: string; hint: string; numbers: Map<string, number>; parts: Array<Part<ReportFinding & { reason?: string }>>; empty?: string; issueStatus: (tag?: string) => string; runNumber: number; openFirst?: boolean; focusKey?: string | null; reveal?: boolean; onFocused?: () => void }) {
  const id = useId();
  const count = parts.reduce((sum, p) => sum + p.items.length, 0);
  if (count === 0 && !empty) return null;
  let shown = 0;
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <div className="pb-3">
        <h2 id={id} className={`flex items-baseline gap-2 ${sectionTitle}`}>{title} <span className="text-sm font-normal text-muted tabular-nums">{count}</span></h2>
        {count > 0 && <p className="mt-1 text-sm text-muted">{hint}</p>}
      </div>
      {count === 0 ? <p className="text-sm text-muted">{empty}</p> : (
        <ol className="divide-y divide-line border-y border-line">
          {parts.flatMap((p) => p.items.map((f) => {
            shown += 1;
            return <FindingRow key={f.key} f={f} n={numbers.get(f.key)} mark={p.mark} tag={p.tag} note={p.note ? f.reason : undefined} detail={p.detail?.(f)} action={p.action?.(f)} dismiss={p.dismiss?.(f)} copy={<CopyIssue f={f} status={issueStatus(p.tag)} runNumber={runNumber} />} autoOpen={openFirst && shown === 1} focus={f.key === focusKey} reveal={reveal} onFocused={onFocused} />;
          }))}
        </ol>
      )}
    </section>
  );
}
