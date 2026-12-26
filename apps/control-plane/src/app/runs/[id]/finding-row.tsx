"use client";
import { useEffect, useId, useRef, useState } from "react";
import { rowTitle, sectionTitle } from "../../../components/controls.ts";
import { Icon } from "../../../components/icon.tsx";
import { ConfirmedMark, Person } from "../../../components/person.tsx";
import { Severity } from "../../../components/severity.tsx";
import { findingAnchor } from "../../../runs/finding-anchor.ts";
import { EvidenceWindow, type Sight } from "./evidence-window.tsx";
import { SECOND_TRY, type PersonTone } from "./person-tones.ts";
import { CopyIssue } from "./run-actions.tsx";
import type { ReportFinding } from "./run-types.ts";

export type Tones = Map<string, PersonTone>;

const NO_TONE: PersonTone = { bar: "var(--muted)", tint: "var(--soft)", text: "var(--muted)", onBar: "var(--paper)", outlined: false };
const personOf = (key: string) => key.slice(0, key.lastIndexOf(":"));
const seenBySecondTry = (f: ReportFinding) => (f.replay as { observed?: string } | null)?.observed?.trim() || null;
const quoted = (words: string | null) => (words ? `“${words}”` : null);
const others = (f: ReportFinding) => f.sameReports.filter((other, i, all) => personOf(other.key) !== personOf(f.key) && all.findIndex((o) => personOf(o.key) === personOf(other.key)) === i);

const stored = (id: string) => ({ id, src: `/api/artifacts/${id}`, href: `/captures/${id}` });

export function sightsOf(f: ReportFinding, host: string, tones: Tones): Sight[] {
  const at = (page: string | null) => (page ? (page.startsWith("/") ? `${host}${page}` : page) : host);
  return [
    ...[f, ...f.sameReports].flatMap((r) => (r.screenshots.reported ? [{ ...stored(r.screenshots.reported), who: r.personaName, tone: tones.get(personOf(r.key)) ?? NO_TONE, address: at(r.page), caption: r.quote ? `${r.personaName} said` : `When ${r.personaName} reported it`, words: quoted(r.quote), alt: `The page when ${r.personaName} reported “${r.title}”` }] : [])),
    ...(f.screenshots.replayed ? [{ ...stored(f.screenshots.replayed), who: "Second try", tone: SECOND_TRY, address: "Where the second try ended", caption: "Second try saw", words: seenBySecondTry(f), alt: `The page where the second try of “${f.title}” ended` }] : []),
  ];
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="mt-1.5 flex flex-col gap-[5px]">
      {steps.map((step, i) => <li key={i} className="grid grid-cols-[20px_minmax(0,1fr)] gap-1.5"><span aria-hidden className="text-muted">{i + 1}</span><span className="wrap-anywhere">{step}</span></li>)}
    </ol>
  );
}

function FindingText({ f, detail, pictured }: { f: ReportFinding; detail?: string; pictured: boolean }) {
  const second = seenBySecondTry(f);
  const paged = (page: string | null) => page && page !== "/" && !pictured;
  return (
    <>
      <p className="text-muted">{f.personaName} was trying to: {f.goalText}</p>
      <p className="whitespace-pre-line">{f.observed}</p>
      {f.replayedAsDefect && <p className="text-muted">{f.personaName} called it a rough edge, but it kept them from a goal, so Trawler tried it again too.</p>}
      {detail && <p><span className="text-muted">Why it is not settled: </span>{detail}</p>}
      <div><h3 className="font-semibold">Steps to repeat</h3><Steps steps={f.reproduction} /></div>
      {paged(f.page) && <p><span className="text-muted">Page: </span><span className="font-mono text-xs">{f.page}</span></p>}
      {second && !f.screenshots.replayed && <p><span className="text-muted">Second try saw: </span>{second}</p>}
      {f.quote && !f.screenshots.reported && <p><span className="text-muted">{f.personaName} said: </span>“{f.quote}”</p>}
      {f.sameReports.map((other) => (
        <details key={other.key} className="border-t border-line pt-3">
          <summary className="min-h-6 cursor-pointer underline-offset-4 hover:underline">{personOf(other.key) === personOf(f.key) ? `${other.personaName} met it again` : `${other.personaName} met it too`}: {other.title}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-muted">{other.personaName} was trying to: {other.goalText}</p>
            <p className="whitespace-pre-line">{other.observed}</p>
            {other.page && other.page !== "/" && <p><span className="text-muted">Page: </span><span className="font-mono text-xs">{other.page}</span></p>}
            {other.quote && !other.screenshots.reported && <p><span className="text-muted">{other.personaName} said: </span>“{other.quote}”</p>}
            <Steps steps={other.reproduction} />
          </div>
        </details>
      ))}
    </>
  );
}

export interface FindingRowProps {
  f: ReportFinding;
  host: string;
  tones: Tones;
  confirmed?: boolean;
  landing?: boolean;
  settled?: boolean;
  note?: string;
  detail?: string;
  action?: React.ReactNode;
  dismiss?: React.ReactNode;
  copy?: React.ReactNode;
  autoOpen?: boolean;
  focus?: boolean;
  reveal?: boolean;
  onFocused?: () => void;
}

export function FindingRow({ f, host, tones, confirmed = false, landing, settled = false, note, detail, action, dismiss, copy, autoOpen = false, focus, reveal, onFocused }: FindingRowProps) {
  const summary = useRef<HTMLElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const [wide, setWide] = useState(false);
  const [openedBySelf] = useState(autoOpen);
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
  const address = () => {
    if (window.location.hash !== `#${anchor}`) window.history.replaceState(null, "", `#${anchor}`);
  };
  const keepInAddress = (event: { currentTarget: { open: boolean; dataset?: DOMStringMap } }) => {
    if (event.currentTarget.dataset?.opened === "auto") {
      delete event.currentTarget.dataset.opened;
      if (event.currentTarget.open) return;
    }
    if (event.currentTarget.open) address();
    else if (window.location.hash === `#${anchor}`) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#findings`);
  };
  const sights = sightsOf(f, host, tones);
  const tone = tones.get(personOf(f.key));
  const names = (
    <>
      <Person tone={tone} name={f.personaName} />
      {others(f).map((other) => <Person key={other.key} tone={tones.get(personOf(other.key))} name={other.personaName} />)}
    </>
  );
  const evidence = sights.length > 0 && <EvidenceWindow sights={sights} confirmed={confirmed} landing={landing} wide={wide} onWide={setWide} onOpen={address} />;
  const text = <FindingText f={f} detail={detail} pictured={sights.length > 0} />;
  const buttons = (copy || dismiss) && <div className="flex flex-wrap items-start gap-2.5">{copy}{dismiss && <div className="min-w-0 has-[form]:basis-full">{dismiss}</div>}</div>;
  const thumb = sights[0];
  return (
    <li id={anchor} className={confirmed ? "scroll-mt-4" : "border-t border-line last:border-b"}>
      {confirmed ? (
        <details ref={details} open={openedBySelf || undefined} data-opened={openedBySelf ? "auto" : undefined} data-wide={wide || undefined} data-pictured={sights.length > 0 || undefined} onToggle={keepInAddress} className="defect group rounded-card bg-panel ring-1 ring-line hover:not-open:ring-ink">
          <summary ref={summary} className="cursor-pointer list-none rounded-card [&::-webkit-details-marker]:hidden">
            <span className={`grid gap-1 p-3 group-open:block group-open:p-0 md:gap-6 ${thumb ? "md:grid-cols-[300px_minmax(0,1fr)]" : ""}`}>
              {thumb && <img src={thumb.src} alt="" width={1280} height={720} loading="lazy" className="h-auto w-full self-start rounded-lg ring-1 ring-line group-open:hidden" />}
              <span className={`flex min-w-0 flex-col items-start gap-2.5 px-1.5 pt-3 pb-2 group-open:gap-3 group-open:p-0 md:py-2.5 md:pr-4 ${thumb ? "md:pl-0" : "md:pl-3"}`}>
                <span className="flex flex-wrap items-center gap-x-[18px] gap-y-1"><Severity severity={f.severity} />{names}{!thumb && <span className="hidden group-open:contents"><ConfirmedMark tone={tone} second={SECOND_TRY} /></span>}</span>
                <strong className="text-xl font-semibold text-balance wrap-anywhere group-open:text-2xl">{f.title}</strong>
                <span className="line-clamp-2 wrap-anywhere group-open:hidden">{f.observed}</span>
                <span className="flex flex-wrap items-center gap-x-[18px] gap-y-1 group-open:hidden"><ConfirmedMark tone={tone} second={SECOND_TRY} /><span className="font-medium underline underline-offset-4">Show steps</span></span>
              </span>
            </span>
          </summary>
          {evidence && <div className="defect-window min-w-0">{evidence}</div>}
          <div className="defect-text flex max-w-[75ch] min-w-0 flex-col gap-5 wrap-anywhere">{text}{buttons}</div>
        </details>
      ) : (
        <details ref={details} open={openedBySelf || undefined} data-opened={openedBySelf ? "auto" : undefined} onToggle={keepInAddress} className="group">
          <summary ref={summary} className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_20px] items-start gap-x-6 gap-y-1 py-4 [&::-webkit-details-marker]:hidden">
            <strong className={`${rowTitle} group-hover:not-group-open:underline group-hover:not-group-open:decoration-1 group-hover:not-group-open:underline-offset-4 ${settled ? "font-normal text-muted" : ""}`}>{f.title}</strong>
            <span aria-hidden className="mt-[3px] text-muted motion-safe:transition-transform group-open:rotate-180"><Icon name="chevron" className="size-5" /></span>
            <span className="col-start-1 flex flex-wrap items-center gap-x-[18px] gap-y-1 text-muted">{!settled && <Severity severity={f.severity} />}{names}</span>
            {note && <span className="col-start-1 line-clamp-2 max-w-[70ch] wrap-anywhere text-muted group-open:hidden">{note}</span>}
          </summary>
          <div className="flex flex-col gap-5 pt-2 pb-7 wrap-anywhere">
            {evidence && <div className={wide ? "" : "max-w-[760px]"}>{evidence}</div>}
            <div className="flex max-w-[70ch] flex-col gap-4">{text}</div>
            {buttons}
          </div>
        </details>
      )}
      {action && <div className="pb-4">{action}</div>}
    </li>
  );
}

export type Part<T extends ReportFinding> = { items: T[]; tag?: string; settled?: boolean; note?: (f: T) => string | undefined; detail?: (f: T) => string | undefined; action?: (f: T) => React.ReactNode; dismiss?: (f: T) => React.ReactNode };
export type AnyPart = Part<ReportFinding>;
export const part = <T extends ReportFinding>(p: Part<T>) => p as unknown as AnyPart;

interface GroupProps {
  title: string;
  hint?: string;
  lead?: boolean;
  parts: AnyPart[];
  host: string;
  tones: Tones;
  issueStatus: (tag?: string) => string;
  runNumber: number;
  openFirst?: boolean;
  fresh?: (key: string) => boolean;
  focusKey?: string | null;
  reveal?: boolean;
  onFocused?: () => void;
}

export function Group({ title, hint, lead = false, parts, host, tones, issueStatus, runNumber, openFirst = false, fresh, focusKey, reveal, onFocused }: GroupProps) {
  const id = useId();
  if (parts.every((p) => p.items.length === 0)) return null;
  let shown = 0;
  return (
    <section aria-labelledby={id} className={lead ? "" : "mt-16 max-md:mt-12"}>
      <h2 id={id} className={lead ? "sr-only" : sectionTitle}>{title}</h2>
      {hint && !lead && <p className="mt-0.5 max-w-[68ch] text-muted">{hint}</p>}
      <ol className={lead ? "flex flex-col gap-4" : "mt-3.5"}>
        {parts.flatMap((p) => p.items.map((f) => {
          const first = openFirst && ++shown === 1;
          return (
            <FindingRow key={f.key} f={f} host={host} tones={tones} confirmed={lead} landing={lead && fresh?.(f.key)} settled={p.settled} note={p.note?.(f)} detail={p.detail?.(f)} action={p.action?.(f)} dismiss={p.dismiss?.(f)}
              copy={<CopyIssue f={f} status={issueStatus(p.tag)} runNumber={runNumber} primary={first} />} autoOpen={first} focus={f.key === focusKey} reveal={reveal} onFocused={onFocused} />
          );
        }))}
      </ol>
    </section>
  );
}
