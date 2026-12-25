import type { runView } from "../../../runs/report.ts";
import type { RunSummary } from "../../../runs/runs.ts";

export type View = ReturnType<typeof runView>;
export type Data = { run: RunSummary; view: View };
export type ReportFinding = View["report"]["confirmed"][number];
export type UnjudgedFinding = View["report"]["couldNotJudge"][number];
export type DismissedFinding = View["report"]["dismissed"][number];
export type Moved = (key: string, text: string) => Promise<void>;
export type Changed = { onDone: Moved; onRefused: () => Promise<void> };
export const usd = (n: number) => `$${n.toFixed(2)}`;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const prLabel = (number: number | null) => (number ? `PR #${number}` : "the pull request");
