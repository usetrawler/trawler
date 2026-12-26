import { warnNote } from "../../../components/controls.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { turnsOf } from "@usetrawler/protocol";
import { AppShell } from "../../../components/app-shell.tsx";
import { PersonFlag } from "../../../components/person.tsx";
import { PageHead } from "../../../components/page-head.tsx";
import { modelKeyHint } from "../../../credentials/credentials.ts";
import { withOrg } from "../../../db/tenancy.ts";
import { mostRecentProject, projectRunCount, testingConfirmedAt } from "../../../projects/overview.ts";
import { onPrivateNetwork } from "../../../projects/private-target.ts";
import { listPlans, projectForEditing } from "../../../projects/projects.ts";
import { FIRST_RUN_ON_US } from "../../../runs/models.ts";
import { peopleLimitMessage } from "../../../runs/plan-limits.ts";
import { workspacePlan } from "../../../runs/plans.ts";
import { firstRunOnUsLeft, projectRunState, refusalToStart, RunInProgress, TooManyPeople } from "../../../runs/runs.ts";
import { runPath, runTitle } from "../../../runs/status.ts";
import { betaRefusal } from "../../../server/beta.ts";
import { canManageBilling, signedInMember } from "../../../server/auth.ts";
import { getDb } from "../../../server/db.ts";
import { readEnv } from "../../../server/env.ts";
import { shellFor } from "../../../server/shell.ts";
import { CiOnlyPanel } from "../../projects/[id]/ci-only.tsx";
import { StartRun } from "../../projects/[id]/start-run.tsx";
import { signInLine, type Person } from "./sign-in-line.ts";
import { nameList } from "../[id]/verdict.ts";
import { toneOf } from "../[id]/person-tones.ts";
import { StartPicker } from "./start-picker.tsx";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Start run" };

function People({ people, goals, accounts, planHref, fromCi }: { people: Array<Person & { brief: string }>; goals: Array<{ id: string; instruction: string; personaId: string | null }>; accounts: Array<{ ref: string; username: string }>; planHref: string; fromCi: boolean }) {
  const first = [...new Set(goals.map((g) => g.personaId))].flatMap((key) => people.find((p) => p.key === key) ?? []);
  const order = [...first, ...people.filter((p) => !first.includes(p))];
  return (
    <section aria-labelledby="people">
      <h2 id="people" className="sr-only">Who goes in, and what they try</h2>
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,330px),1fr))] gap-3.5">
        {order.map((p, i) => {
          const line = signInLine(p, accounts);
          const turn = order.length === 1 ? "" : i === 0 ? "Goes first. " : `Goes after ${order[i - 1]!.name}. `;
          return (
            <li key={p.key} className="flex flex-col gap-[18px] rounded-card bg-panel px-6 py-[22px] ring-1 ring-line max-sm:px-[18px]">
              <div>
                <h3><PersonFlag big tone={toneOf(people.indexOf(p))} name={p.name} /></h3>
                {p.brief && <p className="mt-2 line-clamp-3 wrap-anywhere text-muted">Told: “{p.brief}”</p>}
              </div>
              <ul aria-label={`Goals of ${p.name}`} className="flex flex-col gap-2.5">
                {goals.filter((g) => g.personaId === p.key).map((g) => <li key={g.id} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2"><span aria-hidden className="mt-[7px] ml-[3px] size-[9px] rounded-full border-[1.5px] border-edge" /><span className="wrap-anywhere">{g.instruction}</span></li>)}
              </ul>
              <p className="mt-auto border-t border-line pt-3.5 text-muted">{turn}{fromCi ? "Uses the account your CI job gives, or signs in as the plan says." : line.missing ? <><span className="text-bad">{line.text}</span> <a href={planHref} className="font-medium text-ink underline underline-offset-4">Add a test account</a></> : line.text}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default async function StartPage({ searchParams }: { searchParams: Promise<{ project?: string; plan?: string }> }) {
  const { project: requestedProject, plan: requestedPlan } = await searchParams;
  const member = await signedInMember(await headers());
  if (!member) redirect("/sign-in");
  const { orgId } = member;
  const shell = await shellFor(member);
  const projects = shell.workspace.projects;
  if (projects.length === 0) redirect("/new");
  const recent = projects.some((p) => p.id === requestedProject) ? null : await withOrg(getDb(), orgId, (tx) => mostRecentProject(tx, orgId));
  const id = projects.find((p) => p.id === requestedProject)?.id ?? projects.find((p) => p.id === recent)?.id ?? projects[0]!.id;
  const env = readEnv();
  const plans = await withOrg(getDb(), orgId, (tx) => listPlans(tx, orgId, id));
  const planId = plans.find((p) => p.id === requestedPlan)?.id ?? plans[0]?.id;
  if (!planId) notFound();
  const [project, keyHint, runs, runState, onUsLeft, plan, confirmedAt] = await withOrg(getDb(), orgId, (tx) =>
    Promise.all([projectForEditing(tx, orgId, id, planId), modelKeyHint(tx, orgId), projectRunCount(tx, orgId, id), projectRunState(tx, orgId, id), env.setup ? firstRunOnUsLeft(tx, orgId) : false, workspacePlan(tx, orgId), testingConfirmedAt(tx, orgId, id)]),
  );
  if (!project || !runState) notFound();
  const offeredOnUs = onUsLeft && project.personas.length <= FIRST_RUN_ON_US.maxPeople;
  const refused = await withOrg(getDb(), orgId, (tx) => refusalToStart(tx, orgId, id, offeredOnUs ? "trawler" : "workspace", planId));
  const refusal = refused instanceof TooManyPeople ? null : refused;
  const accounts = project.accounts.map((a) => ({ ref: a.ref, username: a.username }));
  const withoutAccount = project.personas.find((p) => signInLine(p, accounts).missing);
  const overPlan = project.personas.length > plan.limits.people ? peopleLimitMessage(plan, project.personas.length) : undefined;
  const planHref = `/projects/${id}?plan=${planId}`;
  const ciOnly = onPrivateNetwork(project.target_url);
  const goals = project.goals.map((g) => ({ id: g.key, instruction: g.instruction, personaId: g.persona_key }));
  const goalsPerTurn = turnsOf({ personas: project.personas.map((p) => ({ id: p.key })), goals }).map((t) => t.goalIds.length);
  const names = project.personas.map((p) => p.name);
  return (
    <AppShell shell={shell} current={{ project: id }}>
      <PageHead
        conclusion
        eyebrow={<nav aria-label="Breadcrumb" className="flex flex-wrap gap-x-2"><a href={`/projects/${id}/overview`} className="hover:text-ink hover:underline">{project.name}</a><span aria-hidden>/</span><span aria-current="page" className="font-semibold text-ink">{ciOnly ? "Run from CI" : runs === 0 ? "First run" : "Start run"}</span></nav>}
        title={withoutAccount && !ciOnly ? `${withoutAccount.name} needs a test account` : `${names.length > 3 ? `${names.length} people` : nameList(names)} ${names.length === 1 ? "is" : "are"} ready`}
        subtitle={`${names.length === 1 ? "An AI person" : "They are AI people. Each"} opens a real browser on ${new URL(project.target_url).host} and tries ${goals.length === 1 ? "this goal" : `these ${goals.length} goals`}. If something breaks, a second AI agent checks it.${ciOnly ? " This address is on a private network, so the run starts from your CI job." : ""}`}
      />
      <div className="flex flex-col gap-8">
        {(projects.length > 1 || plans.length > 1) && <StartPicker key={`${id}:${planId}`} projects={projects} project={id} plans={plans.map((p) => ({ id: p.id, name: p.name, people: p.people }))} plan={planId} />}
        <People people={project.personas} goals={goals} accounts={accounts} planHref={planHref} fromCi={ciOnly} />
        {ciOnly ? (
          <CiOnlyPanel key={id} projectId={id} projectName={project.name} host={new URL(project.target_url).host} confirmedAt={confirmedAt?.toISOString() ?? null} changeHref={planHref} />
        ) : runState.paused ? (
          <p role="status" className={warnNote}>
            Runs on this project are paused{runState.liveRun ? <>, and <a href={runPath(runState.liveRun.number)} className="underline underline-offset-4">{runTitle(runState.liveRun.number)}</a> is still stopping</> : null}. Resume them from the <a href={`/projects/${id}/overview`} className="underline underline-offset-4">project</a> to start one.
          </p>
        ) : (
          <StartRun
            key={planId}
            projectId={id}
            changeHref={planHref}
            planId={planId}
            projectName={project.name}
            planLabel={plans.length > 1 ? project.plan.name : undefined}
            personas={project.personas.length}
            goalsPerTurn={goalsPerTurn}
            keyHint={keyHint}
            canManageKey={canManageBilling(member)}
            authorisedBefore={runs > 0 || confirmedAt !== null}
            firstRunOnUs={onUsLeft}
            refusal={refusal ? { message: refusal.message, ...(refusal instanceof RunInProgress ? { activeRun: refusal.run } : {}) } : undefined}
            closedBeta={betaRefusal(member.email) ?? undefined}
            blocked={withoutAccount ? `${withoutAccount.name} needs a test account to sign in.` : overPlan}
          />
        )}
      </div>
    </AppShell>
  );
}
