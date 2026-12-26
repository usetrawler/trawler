const fieldShape = "min-w-0 rounded-md border bg-panel text-ink outline-none transition-colors placeholder:text-muted";
const fieldBase = `${fieldShape} border-edge hover:border-ink focus:border-ink focus:ring-2 focus:ring-ink/10`;

export const field = `h-11 px-3.5 text-base sm:text-sm ${fieldBase}`;
export const invalidField = `h-11 px-3.5 text-base sm:text-sm ${fieldShape} border-bad focus-visible:ring-2 focus-visible:ring-bad/30`;
export const keyField = `${field} font-mono`;
export const bigKeyField = `h-14 px-4 font-mono text-lg ${fieldBase}`;
export const area = `px-3.5 py-2.5 text-base sm:text-sm ${fieldBase}`;

const button = (size: string) => `inline-flex ${size} shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition motion-safe:active:scale-[0.98]`;
const buttonSize = button("min-h-11 px-[18px] text-sm");
const bigSize = button("min-h-13 px-6 text-lg");
const off = "disabled:cursor-not-allowed disabled:border-transparent disabled:bg-soft disabled:text-muted disabled:filter-none disabled:active:scale-100 aria-disabled:cursor-not-allowed aria-disabled:border-transparent aria-disabled:bg-soft aria-disabled:text-muted aria-disabled:filter-none aria-disabled:active:scale-100";
const primary = `bg-action text-on-action hover:brightness-105 ${off}`;
const secondary = `border border-edge hover:border-ink ${off}`;

export const primaryButton = `${buttonSize} ${primary}`;
export const bigPrimaryButton = `${bigSize} ${primary}`;
export const secondaryButton = `${buttonSize} ${secondary}`;
export const bigSecondaryButton = `${bigSize} ${secondary}`;
export const dangerButton = `${buttonSize} border border-bad text-bad hover:bg-bad/10 ${off}`;

export const link = "underline underline-offset-4 hover:text-muted";
export const mutedLink = "underline underline-offset-4 hover:text-ink";
export const quietLink = "underline-offset-4 hover:text-ink hover:underline";
export const removeLink = "underline-offset-4 hover:text-bad hover:underline";
export const rowLink = "group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4";
export const textButton = `text-sm text-muted ${mutedLink}`;
export const quietButton = "min-h-11 px-3 text-sm text-muted hover:text-ink aria-disabled:cursor-wait aria-disabled:opacity-60";
export const tapArea = "-my-2.5 inline-block py-2.5";

export const panel = "rounded-card bg-panel ring-1 ring-line";
export const menuPanel = "rounded-card bg-panel ring-1 ring-line shadow-[0_18px_50px_rgb(0_0_0/0.22)]";
export const rows = "divide-y divide-line border-y border-line";
export const bubble = "rounded-[4px_12px_12px_12px] px-3.5";

export const checkbox = "checkbox mt-px size-[22px] shrink-0 cursor-pointer appearance-none rounded-md border border-edge bg-panel hover:border-ink checked:border-ink checked:bg-ink";

export const chip = "inline-flex h-9 max-sm:h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors";
export const chipOn = `${chip} border-ink bg-ink text-paper`;
export const chipOff = `${chip} border-edge text-muted hover:border-ink hover:text-ink`;

export const display = "text-5xl font-semibold text-balance wrap-anywhere max-md:text-4xl";
export const pageTitle = "text-3xl font-semibold text-balance wrap-anywhere max-md:text-2xl max-md:leading-[30px]";
export const stageTitle = "text-2xl font-semibold text-balance wrap-anywhere";
export const sectionTitle = "text-xl font-semibold text-balance wrap-anywhere";
export const rowTitle = "text-lg font-medium wrap-anywhere";
export const lead = "max-w-text text-lg font-normal text-pretty text-muted max-md:text-base";

export const errorNote = "notice notice-bad text-sm";
export const warnNote = "notice notice-warn text-sm";
export const okNote = "notice notice-ok text-sm";
export const infoNote = "notice text-sm";

export const tabRow = "flex gap-x-5 border-b border-line sm:gap-x-7";
export const tab = (on: boolean) => `-mb-px flex min-h-[46px] shrink-0 items-center gap-1.5 border-b-2 text-sm font-medium whitespace-nowrap ${on ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`;
export const tabCount = "text-sm font-normal text-muted tabular-nums";
export const phoneEdgeFade = "max-sm:pr-7 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)]";
