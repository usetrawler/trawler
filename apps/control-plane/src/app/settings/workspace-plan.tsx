import { PLAN_LABEL, type WorkspacePlan as Plan } from "../../runs/plan-limits.ts";
import { SettingsSection } from "./settings-section.tsx";
import { rows as ruled } from "./styles.ts";
import { link } from "../../components/controls.ts";

export function WorkspacePlan({ plan, projects, runsToday }: { plan: Plan; projects: number; runsToday: number }) {
  const rows = [
    { label: "Projects", used: projects, limit: plan.limits.projects, note: null },
    { label: "Hosted runs today (UTC)", used: runsToday, limit: plan.limits.runsPerDay, note: "Counted when a run starts, including Run again." },
    { label: "People in a run", used: null, limit: plan.limits.people, note: null },
  ];
  const mail = <a href="mailto:contact@usetrawler.com" className={`text-ink ${link}`}>contact@usetrawler.com</a>;
  const more = plan.plan === "free"
    ? <>Past these limits, run the product on your own machine with the local runner, or write to {mail} about the Team plan.</>
    : <>Trawler sets the plan. Write to {mail} to change it or raise a limit.</>;
  return (
    <SettingsSection id="plan-heading" title="Billing" about={<><p>This workspace is on <strong className="font-semibold text-ink">{PLAN_LABEL[plan.plan]}</strong>.</p><p>{more}</p></>}>
      <dl className={ruled}>
        {rows.map((row) => (
          <div key={row.label} className="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt>{row.label}</dt>
            <dd className="flex flex-col gap-1 sm:items-end">
              <span className="tabular-nums">{row.used === null ? row.limit : !Number.isFinite(row.limit) ? `${row.used}, no limit` : row.used > row.limit ? `${row.used}, over the ${row.limit} this plan includes` : `${row.used} of ${row.limit}`}</span>
              {row.note && <span className="text-sm text-muted">{row.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </SettingsSection>
  );
}
