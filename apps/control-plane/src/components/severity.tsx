const LOOK: Record<string, string> = { high: "border-transparent bg-bad text-on-bad", medium: "border-bad text-bad" };

export function Severity({ severity }: { severity: string }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-[5px] border px-[9px] text-xs font-semibold whitespace-nowrap capitalize ${LOOK[severity] ?? "border-line text-muted"}`}>
      {severity}<span className="sr-only"> severity</span>
    </span>
  );
}
