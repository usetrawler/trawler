import { randomBytes } from "node:crypto";
import type { LanguageModel } from "ai";
import { Budget, checkAccount, groupDefects, judge, planSecondRound, runReplay, runRoleSession, runTogether, SecretScrubber, seenPages, TOGETHER, withStandIn, type Browser } from "@usetrawler/core";
import { ACCOUNT_CHECK_STEPS, MAX_GROUPED_DEFECTS, trimStory, turnsBuiltOn, turnsOf, type DefectToGroup, type Finding, type Persona, type ProjectConfig, type RoleResult, type RunEventInput, type StoryEntry } from "@usetrawler/protocol";
import type { RunSummary } from "./run-dir.ts";
import { blockedRequest } from "./blocked-request.ts";

const CLOSE_TIMEOUT_MS = 10_000;
export const SECOND_ROUND_JOB = "plan:second-round";
const MAX_JOB_ERROR = 2000;
const SHARE_BEFORE_REPLAYS = 0.5;
const GROUPED_OBSERVED_CHARS = 600;
const GROUPED_STEPS = 12;
const GROUPED_STEP_CHARS = 200;
const GROUPED_GOAL_CHARS = 300;

export type OpenBrowser = (opts: { onBlocked: (url: string, cause?: string) => void; scrubber: SecretScrubber }) => Promise<Browser>;

export async function localRun(opts: {
  project: ProjectConfig;
  agentModel: LanguageModel;
  agentModelId: string;
  judgeModel: LanguageModel;
  judgeModelId: string;
  agentStandIn?: LanguageModel;
  judgeStandIn?: LanguageModel;
  budgetUsd: number;
  maxSteps: number;
  replaySteps: number;
  emit: (e: RunEventInput) => void;
  openBrowser: OpenBrowser;
  look?: boolean;
  secondRound?: boolean;
  together?: { maxSteps: number };
}): Promise<RunSummary> {
  const startedAt = new Date().toISOString();
  const budget = new Budget(opts.budgetUsd);
  const summary: RunSummary = {
    project: opts.project.name, agentModel: opts.agentModelId, judgeModel: opts.judgeModelId,
    startedAt, finishedAt: startedAt, budgetUsd: opts.budgetUsd, totalCostUsd: 0, jobs: [], roles: [], replays: {}, replayErrors: {}, verdicts: {}, judgeErrors: {}, sameAs: {},
    people: Object.fromEntries(opts.project.personas.map((p) => [p.id, p.name])),
    browserFailures: [],
  };
  const agentModel = () => withStandIn(opts.agentModel, opts.agentStandIn);
  const judgeModel = () => withStandIn(opts.judgeModel, opts.judgeStandIn);
  const scrubberFor = () => SecretScrubber.forProject(opts.project);
  let findingNo = 0;

  const blockedFor = (jobId: string, scrubber: SecretScrubber) => (url: string, cause?: string) => {
    try {
      const event = scrubber.scrub(blockedRequest(jobId, url, cause));
      opts.emit(event);
      if (cause && event.type === "blocked_request") summary.browserFailures!.push({ jobId, url: event.url, cause });
    } catch {
      return;
    }
  };
  const withBrowser = async <T>(jobId: string, scrubber: SecretScrubber, fn: (b: Browser) => Promise<T>): Promise<T> => {
    const browser = await opts.openBrowser({ onBlocked: blockedFor(jobId, scrubber), scrubber });
    try {
      return await fn(browser);
    } finally {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([browser.close().catch(() => undefined), new Promise((r) => (timer = setTimeout(r, CLOSE_TIMEOUT_MS)))]);
      clearTimeout(timer);
    }
  };
  const failure = (scrubber: SecretScrubber, err: unknown) => scrubber.scrub(err instanceof Error ? err.message : String(err));
  const noUsage = (model: string) => ({ model, inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0 });
  const recordFailure = (jobId: string, kind: "account_check" | "role_session" | "replay", error: string) => {
    try {
      opts.emit({ type: "job_started", jobId, kind });
      opts.emit({ type: "job_finished", jobId, usage: noUsage(opts.agentModelId), stoppedBy: "error", error });
    } catch {
      return;
    }
  };

  for (const ref of new Set(opts.project.personas.flatMap((p) => (p.accountRef ? [p.accountRef] : [])))) {
    if (budget.exceeded) break;
    const jobId = `account:${ref}`;
    const scrubber = scrubberFor();
    const checked = await withBrowser(jobId, scrubber, (b) =>
      checkAccount({ model: agentModel(), modelId: opts.agentModelId, project: opts.project, accountRef: ref, browserTools: b.tools, fillField: b.fillField, scrubber, budget, maxSteps: Math.min(ACCOUNT_CHECK_STEPS, opts.replaySteps), emit: opts.emit }),
    ).catch((err) => {
      recordFailure(jobId, "account_check", failure(scrubber, err));
      summary.jobs.push({ jobId, ...noUsage(opts.agentModelId) });
      return null;
    });
    if (!checked) continue;
    summary.jobs.push({ jobId, ...checked.usage });
    if (checked.signIn.outcome === "refused") {
      const username = opts.project.accounts.find((a) => a.ref === ref)?.username ?? ref;
      summary.refusedAccount = `The product refused the username and password of ${username}: ${checked.signIn.observed}`;
      summary.totalCostUsd = budget.spent;
      summary.finishedAt = new Date().toISOString();
      return summary;
    }
  }

  const goalsSeen = () => [...opts.project.goals, ...(summary.secondRound?.goals ?? [])];
  const clipped = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
  const groupsOf = async (reported: Array<{ finding: Finding; persona: string }>) => {
    const alone = reported.map((r) => [r]);
    if (reported.length < 2 || reported.length > MAX_GROUPED_DEFECTS || budget.exceeded) return alone;
    const defects: DefectToGroup[] = reported.map(({ finding, persona }) => ({
      key: finding.id,
      person: opts.project.personas.find((p) => p.id === persona)?.name ?? persona,
      goal: clipped(goalsSeen().find((g) => g.id === finding.goal)?.instruction ?? finding.goal, GROUPED_GOAL_CHARS),
      title: finding.title,
      observed: clipped(finding.observed, GROUPED_OBSERVED_CHARS),
      reproduction: finding.reproduction.slice(0, GROUPED_STEPS).map((step) => clipped(step, GROUPED_STEP_CHARS)),
    }));
    const grouped = await groupDefects({ model: judgeModel(), modelId: opts.judgeModelId, defects, scrubber: scrubberFor(), budget, emit: opts.emit });
    summary.jobs.push({ jobId: "group", ...grouped.usage });
    if (!grouped.groups) return alone;
    const byId = new Map(reported.map((r) => [r.finding.id, r]));
    const order = reported.map((r) => r.finding.id);
    return grouped.groups.map((keys) => keys.toSorted((x, y) => order.indexOf(x) - order.indexOf(y)).map((key) => byId.get(key)!)).toSorted((x, y) => order.indexOf(x[0]!.finding.id) - order.indexOf(y[0]!.finding.id));
  };
  const replay = async (finding: Finding, persona: string) => {
    const accountRef = opts.project.personas.find((p) => p.id === persona)?.accountRef;
    const scrubber = scrubberFor();
    const replayed = await withBrowser(`replay:${finding.id}`, scrubber, (b) =>
      runReplay({
        model: agentModel(), modelId: opts.agentModelId, finding, project: opts.project, accountRef,
        browserTools: b.tools, fillField: b.fillField, botProtection: () => b.botProtection?.() ?? null, captcha: () => b.captcha?.() ?? null, scrubber, budget,
        ...(opts.look ? { look: true, screenshot: () => b.screenshot() } : {}), maxSteps: opts.replaySteps * Math.max(1, new Set(finding.by ?? []).size), emit: opts.emit,
        openBrowser: () => opts.openBrowser({ scrubber, onBlocked: blockedFor(`replay:${finding.id}`, scrubber) }),
      }),
    ).catch((err) => {
      const error = failure(scrubber, err);
      recordFailure(`replay:${finding.id}`, "replay", error);
      summary.replayErrors[finding.id] = error;
      summary.jobs.push({ jobId: `replay:${finding.id}`, ...noUsage(opts.agentModelId) });
      return null;
    });
    if (!replayed) return null;
    summary.jobs.push({ jobId: `replay:${finding.id}`, ...replayed.usage });
    summary.replays[finding.id] = replayed.observation;
    return replayed.observation;
  };

  const turns = turnsOf(opts.project);
  const teamed = turns.length > opts.project.personas.length;
  const signUpSeed = randomBytes(24).toString("base64url");
  const story: StoryEntry[] = [];
  const byPersona = new Map<string, RoleResult>();
  const seen = opts.secondRound ? seenPages() : null;
  const lostTurns = new Map<number, string>();
  const play = async (session: { persona: Persona; goalIds: string[]; jobId: string; project: ProjectConfig; returning: boolean; secondRound?: Budget }) => {
    const { persona, jobId } = session;
    const scrubber = scrubberFor();
    const told: StoryEntry[] = [];
    const emit = (e: RunEventInput) => {
      if (e.type === "note") told.push({ personaId: persona.id, name: persona.name, text: e.text });
      if (e.type === "goal_status" && e.outcome.status !== "not_attempted") {
        told.push({ personaId: persona.id, name: persona.name, goal: session.project.goals.find((g) => g.id === e.outcome.goal)?.instruction ?? e.outcome.goal, status: e.outcome.status, text: e.outcome.note });
      }
      opts.emit(e);
    };
    const { result, usage } = await withBrowser(jobId, scrubber, (b) =>
      runRoleSession({
        model: agentModel(), modelId: opts.agentModelId, persona, project: session.project,
        browserTools: seen ? seen.watch(b.tools, persona.id) : b.tools, fillField: b.fillField, accountForm: b.accountForm?.bind(b), scrubber, budget: session.secondRound ?? budget, maxSteps: opts.maxSteps, emit,
        newFindingId: () => `f${++findingNo}`, pageUrl: () => b.pageUrl(), botProtection: () => b.botProtection?.() ?? null,
        goalIds: session.goalIds, story: trimStory(story), signUpSeed, jobId,
        returning: session.returning,
        ...(opts.look ? { look: true, screenshot: () => b.screenshot() } : {}),
      }),
    ).catch((err): { result: RoleResult; usage: ReturnType<typeof noUsage> } => {
      const error = failure(scrubber, err);
      recordFailure(jobId, "role_session", error);
      return {
        result: { persona: persona.id, goals: session.goalIds.map((goal) => ({ goal, status: "not_attempted", note: "" })), findings: [], stoppedBy: "error", error },
        usage: noUsage(opts.agentModelId),
      };
    });
    story.push(...told);
    const earlier = byPersona.get(persona.id);
    byPersona.set(persona.id, earlier
      ? { ...(session.secondRound ? earlier : result), goals: [...earlier.goals, ...result.goals], findings: [...earlier.findings, ...result.findings] }
      : result);
    summary.jobs.push({ jobId, ...usage });
    return result;
  };
  for (const [i, turn] of turns.entries()) {
    if (budget.exceeded) break;
    const persona = opts.project.personas.find((p) => p.id === turn.personaId)!;
    const jobId = teamed ? `role:${persona.id}#${i + 1}` : `role:${persona.id}`;
    const failedTurn = lostTurns.get(i);
    if (failedTurn) {
      const note = `not started: ${failedTurn} ended in an error, so this turn would have built on what never happened`;
      const skipped: RoleResult = { persona: persona.id, goals: turn.goalIds.map((goal) => ({ goal, status: "not_attempted", note })), findings: [], stoppedBy: "error", error: note };
      const earlier = byPersona.get(persona.id);
      byPersona.set(persona.id, earlier ? { ...earlier, goals: [...earlier.goals, ...skipped.goals] } : skipped);
      continue;
    }
    const result = await play({ persona, goalIds: turn.goalIds, jobId, project: opts.project, returning: turns.slice(0, i).some((t) => t.personaId === persona.id) });
    if (teamed && result.stoppedBy === "error") {
      for (const later of turnsBuiltOn(opts.project, i)) if (!lostTurns.has(later)) lostTurns.set(later, `the turn of ${persona.name} (${jobId})`);
    }
  }

  const notPlayed = !seen ? null
    : budget.exceeded ? "the budget ran out before the second round"
    : seen.pages().length === 0 ? "nobody saw a page to plan it from"
    : null;
  if (notPlayed) summary.secondRound = { goals: [], passedBy: [], sessions: [], error: notPlayed };
  if (seen && !notPlayed) {
    const firstRound = [...byPersona.values()];
    const tell = (e: RunEventInput) => {
      try {
        opts.emit(e);
      } catch {
        return;
      }
    };
    const spentBefore = budget.spent;
    tell({ type: "job_started", jobId: SECOND_ROUND_JOB, kind: "setup" });
    const planned = await planSecondRound({
      model: agentModel(), modelId: opts.agentModelId, budget, scrubber: scrubberFor(), project: opts.project,
      outcomes: firstRound.flatMap((r) => r.goals.map((g) => ({ ...g, persona: r.persona }))),
      findings: firstRound.flatMap((r) => r.findings.map((f) => ({ persona: r.persona, kind: f.kind, title: f.title }))),
      pages: seen.pages(), unopened: seen.unopened(),
    }).catch((err) => failure(scrubberFor(), err));
    if (typeof planned === "string") {
      const usage = { ...noUsage(opts.agentModelId), costUsd: Math.max(0, budget.spent - spentBefore) };
      tell({ type: "job_finished", jobId: SECOND_ROUND_JOB, usage, stoppedBy: "error", error: planned.slice(0, MAX_JOB_ERROR) });
      summary.jobs.push({ jobId: SECOND_ROUND_JOB, ...usage });
      summary.secondRound = { goals: [], passedBy: [], sessions: [], error: planned };
    } else {
      const plan = scrubberFor().scrub(planned.plan);
      tell({ type: "job_finished", jobId: SECOND_ROUND_JOB, usage: planned.usage, stoppedBy: "done" });
      summary.jobs.push({ jobId: SECOND_ROUND_JOB, ...planned.usage });
      const sessions: NonNullable<RunSummary["secondRound"]>["sessions"] = [];
      summary.secondRound = { goals: plan.goals, passedBy: plan.passedBy, sessions };
      const project = { ...opts.project, goals: [...opts.project.goals, ...plan.goals] };
      const share = budget.exceeded ? budget : budget.part(SHARE_BEFORE_REPLAYS);
      for (const persona of opts.project.personas) {
        const goalIds = plan.goals.filter((g) => g.personaId === persona.id).map((g) => g.id);
        if (goalIds.length === 0) continue;
        if (share.exceeded) {
          const earlier = byPersona.get(persona.id);
          const goals = goalIds.map((goal) => ({ goal, status: "not_attempted" as const, note: "not started: the budget ran out" }));
          byPersona.set(persona.id, earlier ? { ...earlier, goals: [...earlier.goals, ...goals] } : { persona: persona.id, goals, findings: [], stoppedBy: "budget" });
          continue;
        }
        const result = await play({ persona, goalIds, jobId: `role:${persona.id}#second-round`, project, returning: byPersona.has(persona.id), secondRound: share });
        sessions.push({ persona: persona.id, stoppedBy: result.stoppedBy, ...(result.error ? { error: result.error } : {}) });
      }
    }
  }

  if (opts.together && opts.project.personas.length > 1 && budget.exceeded) summary.together = { stoppedBy: "budget", error: "not started: the budget ran out" };
  else if (opts.together && opts.project.personas.length > 1) {
    const scrubber = scrubberFor();
    const played = [...byPersona.values()];
    const spentBefore = budget.spent;
    const { findings, usage, stoppedBy, error } = await runTogether({
      model: agentModel(), modelId: opts.agentModelId, project: opts.project, budget: budget.part(SHARE_BEFORE_REPLAYS), scrubber, maxSteps: opts.together.maxSteps, emit: opts.emit, signUpSeed, story,
      outcomes: played.flatMap((r) => r.goals.map((g) => ({ ...g, persona: r.persona }))),
      reported: played.flatMap((r) => r.findings),
      newFindingId: () => `f${++findingNo}`,
      openBrowser: () => opts.openBrowser({ scrubber, onBlocked: blockedFor(TOGETHER, scrubber) }),
      ...(opts.look ? { look: true } : {}),
    }).catch((err) => ({ findings: [], usage: { ...noUsage(opts.agentModelId), costUsd: Math.max(0, budget.spent - spentBefore) }, stoppedBy: "error" as const, error: failure(scrubber, err) }));
    summary.jobs.push({ jobId: TOGETHER, ...usage });
    summary.together = { stoppedBy, ...(error ? { error } : {}) };
    for (const finding of findings) {
      const persona = finding.by?.at(-1) ?? opts.project.personas[0]!.id;
      const earlier = byPersona.get(persona);
      byPersona.set(persona, earlier ? { ...earlier, findings: [...earlier.findings, finding] } : { persona, goals: [], findings: [finding], stoppedBy });
    }
  }

  summary.roles.push(...byPersona.values());

  const reported = summary.roles.flatMap((role) => role.findings.filter((f) => f.kind === "defect").map((finding) => ({ finding, persona: role.persona })));
  const groups = await groupsOf(reported);
  const sameAs = (summary.sameAs = {} as Record<string, string>);
  for (const [first, ...same] of groups) for (const other of same) sameAs[other.finding.id] = first!.finding.id;
  for (const group of groups) {
    for (const [i, { finding, persona }] of group.entries()) {
      if (budget.exceeded) break;
      const replayed = await replay(finding, persona);
      if (!replayed) break;
      const wroteNoReport = !replayed.completed && replayed.blockedAt === null && !replayed.botProtection;
      const next = group[i + 1];
      if (wroteNoReport && next) {
        for (const member of group) sameAs[member.finding.id] = next.finding.id;
        delete sameAs[next.finding.id];
        continue;
      }
      if (wroteNoReport || budget.exceeded) break;
      const judged = await judge({ model: judgeModel(), modelId: opts.judgeModelId, finding, observation: replayed, scrubber: scrubberFor(), budget, emit: opts.emit });
      summary.jobs.push({ jobId: `judge:${finding.id}`, ...judged.usage });
      if (judged.verdict) summary.verdicts[finding.id] = judged.verdict;
      else if (judged.error) summary.judgeErrors[finding.id] = judged.error;
      break;
    }
  }

  summary.totalCostUsd = budget.spent;
  summary.finishedAt = new Date().toISOString();
  return summary;
}
