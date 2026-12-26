export const panel = "grid gap-x-[72px] gap-y-4 border-t border-line py-10 first:border-t-0 first:pt-0 wide:grid-cols-[300px_minmax(0,1fr)]";
import { dangerButton, errorNote, sectionTitle, secondaryButton } from "../../components/controls.ts";

export const heading = sectionTitle;
export const button = `${secondaryButton} aria-disabled:cursor-wait`;
export const danger = `${dangerButton} aria-disabled:cursor-wait`;
export const alert = errorNote;
export const keepButton = "min-h-11 px-2 text-sm text-muted hover:text-ink aria-disabled:cursor-wait aria-disabled:opacity-60";
export const rows = "divide-y divide-line border-y border-line";
export const row = "flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4";
export const label = "font-medium";
export const done = "text-sm font-medium";
