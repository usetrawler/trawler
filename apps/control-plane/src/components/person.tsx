import type { PersonTone } from "../app/runs/[id]/person-tones.ts";

export function Cursor({ tone, className = "size-[15px]" }: { tone: PersonTone | undefined; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 overflow-visible ${className}`} style={{ color: tone?.bar ?? "var(--muted)" }}>
      <path d="M1 1l5 14 2.2-6.3L14.5 6.5z" stroke="currentColor" strokeWidth={tone?.outlined ? 1.8 : 0} strokeLinejoin="round" fill={tone?.outlined ? "none" : "currentColor"} />
    </svg>
  );
}

export function Person({ tone, name, className = "" }: { tone: PersonTone | undefined; name: string; className?: string }) {
  return (
    <span className={`inline-flex min-w-0 items-center gap-[7px] ${className}`}>
      <Cursor tone={tone} />
      <span className="min-w-0 font-medium wrap-anywhere text-ink">{name}</span>
    </span>
  );
}

export function PersonFlag({ tone, name, big = false }: { tone: PersonTone; name: string; big?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-start">
      <Cursor tone={tone} className={big ? "size-10" : "size-[22px]"} />
      <span className={`min-w-0 rounded-full font-semibold wrap-anywhere ${big ? "mt-6 -ml-1.5 px-[17px] pt-[5px] pb-1.5 text-xl" : "mt-[13px] -ml-[3px] px-[11px] pt-[3px] pb-1 text-xs"}`} style={{ background: tone.bar, color: tone.onBar }}>{name}</span>
    </span>
  );
}

export function ConfirmedMark({ tone, second }: { tone: PersonTone | undefined; second: PersonTone }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
      <span aria-hidden className="relative inline-block h-[18px] w-[26px] shrink-0">
        <Cursor tone={tone} className="absolute top-0 left-0 size-[15px]" />
        <Cursor tone={second} className="absolute top-[3px] left-2.5 size-[15px]" />
      </span>
      Confirmed
    </span>
  );
}
