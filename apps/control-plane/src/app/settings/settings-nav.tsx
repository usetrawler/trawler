import { phoneEdgeFade, tab, tabRow } from "../../components/controls.ts";
import { CurrentTab } from "./current-tab.tsx";

export const SECTIONS = [
  { key: "general", label: "General" },
  { key: "members", label: "Members" },
  { key: "model", label: "AI key and budget" },
  { key: "tokens", label: "Connections" },
  { key: "billing", label: "Billing" },
] as const;

export type Section = (typeof SECTIONS)[number]["key"];

export const sectionOf = (value: string | string[] | undefined): Section => SECTIONS.find((s) => s.key === (Array.isArray(value) ? value[0] : value))?.key ?? "general";

export const settingsHref = (section: Section) => (section === "general" ? "/settings" : `/settings?section=${section}`);

export function SettingsNav({ current }: { current: Section }) {
  return (
    <nav aria-label="Settings" className="mt-6 mb-10 min-w-0">
      <ul className={`${tabRow} overflow-x-auto overflow-y-hidden ${phoneEdgeFade}`}>
        {SECTIONS.map((s) => (
          <li key={s.key} className="shrink-0">
            {s.key === current ? <CurrentTab href={settingsHref(s.key)} className={tab(true)}>{s.label}</CurrentTab> : <a href={settingsHref(s.key)} className={tab(false)}>{s.label}</a>}
          </li>
        ))}
      </ul>
    </nav>
  );
}
