"use client";
import { useState } from "react";
import { Cursor } from "../../../components/person.tsx";
import type { PersonTone } from "./person-tones.ts";

export interface Sight {
  id: string;
  who: string;
  tone: PersonTone;
  address: string;
  caption: string;
  words: string | null;
  alt: string;
}

function Capture({ sight, gone, onGone, onOpen, wide }: { sight: Sight; gone: boolean; onGone: () => void; onOpen: () => void; wide: boolean }) {
  const failedBeforeHydration = (img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0) onGone();
  };
  if (gone) return <p className="grid aspect-video place-items-center bg-window p-4 text-center text-window-muted">This screen capture could not be loaded.</p>;
  return (
    <div className={wide ? "overscroll-x-contain max-md:overflow-x-auto" : ""}>
      <a href={`/captures/${sight.id}`} onClick={onOpen} className={`block bg-window focus-visible:-outline-offset-4 ${wide ? "max-md:w-[980px]" : ""}`}>
        <img ref={failedBeforeHydration} src={`/api/artifacts/${sight.id}`} alt={sight.alt} width={1280} height={720} onError={onGone} className="block h-auto w-full" />
      </a>
    </div>
  );
}

function Tick() {
  return <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="size-[13px] shrink-0"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>;
}

export function EvidenceWindow({ sights, confirmed = false, landing = false, wide, onWide, onOpen }: { sights: Sight[]; confirmed?: boolean; landing?: boolean; wide: boolean; onWide: (wide: boolean) => void; onOpen: () => void }) {
  const [at, setAt] = useState(0);
  const [gone, setGone] = useState<string[]>([]);
  const shown = sights[at] ?? sights[0];
  if (!shown) return null;
  const lost = (id: string) => setGone((ids) => (ids.includes(id) ? ids : [...ids, id]));
  const tabShape = "flex min-h-[38px] min-w-0 items-center gap-2 rounded-t-[9px] px-3.5 text-[14px] font-medium max-md:min-h-11 max-md:px-2.5";
  return (
    <figure className="evidence flex min-w-0 flex-col overflow-hidden rounded-window bg-window text-window-ink">
      <div className="flex min-h-[46px] items-end gap-0.5 bg-window-bar px-2 pt-2">
        <div role="group" aria-label="Whose screen" className="flex min-w-0 items-end gap-0.5">
          {sights.map((s, i) => {
            const label = <><Cursor tone={s.tone} className="size-3.5" /><span className="truncate">{s.who}</span></>;
            return sights.length === 1
              ? <span key={s.id} className={`${tabShape} bg-window-tint`}>{label}</span>
              : <button key={s.id} type="button" aria-pressed={s === shown} onClick={() => setAt(i)} className={`${tabShape} focus-visible:-outline-offset-4 ${s === shown ? "bg-window-tint" : "text-window-muted hover:bg-white/45"}`}>{label}</button>;
          })}
        </div>
        {confirmed && <span className={`mr-1 mb-[5px] ml-auto inline-flex shrink-0 -rotate-3 items-center gap-1.5 self-center rounded-[7px] border-2 border-current bg-window px-2.5 py-0.5 text-[14px] leading-[22px] font-semibold ${landing ? "motion-safe:animate-[stamp_420ms_cubic-bezier(0.23,1,0.32,1)_both]" : ""}`}><Tick />Confirmed</span>}
      </div>
      <div className="flex items-center gap-2.5 border-b border-window-line bg-window-tint px-2.5 py-2">
        <span className="min-w-0 flex-1 truncate rounded-md border border-window-line bg-window px-2.5 font-mono text-xs leading-[26px] text-window-muted">{shown.address}</span>
        <button type="button" aria-pressed={wide} onClick={() => onWide(!wide)} className="min-h-[30px] shrink-0 rounded-md border border-window-edge bg-window px-[11px] text-xs font-medium hover:border-window-ink max-md:min-h-11 max-md:px-3.5">{wide ? "Make smaller" : "Enlarge"}</button>
      </div>
      <Capture key={shown.id} sight={shown} gone={gone.includes(shown.id)} onGone={() => lost(shown.id)} onOpen={onOpen} wide={wide} />
      <figcaption className="@container border-t border-window-line bg-window-tint px-4 py-3 text-[14px] leading-[21px]">
        <ul className={`grid gap-x-5 gap-y-3 ${sights.length > 1 ? "@lg:grid-cols-2" : ""}`}>
          {sights.map((s, i) => (
            <li key={s.id} className={sights.length > 1 ? "grid grid-cols-[104px_minmax(0,1fr)] items-start gap-3.5" : ""}>
              {sights.length > 1 && !gone.includes(s.id) && (
                <button type="button" aria-pressed={s === shown} aria-label={`Show ${s.alt.charAt(0).toLowerCase()}${s.alt.slice(1)}`} onClick={() => setAt(i)} className={`mt-[3px] block overflow-hidden rounded-[5px] ${s === shown ? "ring-2 ring-window-ink" : "ring-1 ring-window-edge hover:ring-window-ink"}`}>
                  <img src={`/api/artifacts/${s.id}`} alt="" width={1280} height={720} onError={() => lost(s.id)} className="block h-auto w-full" />
                </button>
              )}
              <p className="min-w-0 wrap-anywhere"><b className="flex items-center gap-[7px] font-semibold"><Cursor tone={s.tone} className="size-3.5" />{s.caption}</b>{s.words}</p>
            </li>
          ))}
        </ul>
        <p className="mt-2.5 text-xs text-window-muted">Passwords and other secrets are blacked out.</p>
      </figcaption>
    </figure>
  );
}
