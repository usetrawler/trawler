import { tool, type LanguageModel, type ToolSet } from "ai";
import { z } from "zod";
import type { Finding, GoalOutcome, JobUsage, Persona, ProjectConfig, RunEventInput, StopReason, StoryEntry } from "@usetrawler/protocol";
import { browserQueue, closeBrowsers, oneAtATime, OUTAGE_WAITS_MS, runAgentLoop } from "./agent-loop.ts";
import type { BotProtection } from "./bot-protection.ts";
import type { Screenshot } from "./browser.ts";
import type { Budget } from "./llm.ts";
import { LOOK_TOOL, lookTool } from "./look.ts";
import { togetherPrompt } from "./prompts.ts";
import { emitSafely, emptyUsage } from "./replay.ts";
import type { SecretScrubber } from "./secrets.ts";
import { findingUrl, madeUpEmail, madeUpPassword, newSessionState, noteBotProtection, ownPasswordTool, sessionTools, type FillField } from "./session-tools.ts";

export const TOGETHER = "together";
const NUDGE = "Every turn must call a tool; plain text does nothing. Try the next case, and call finish only when the steps are nearly used up.";
const LAST_STEPS = 6;

export interface PersonBrowser {
  tools: ToolSet;
  fillField: FillField;
  screenshot?: () => Promise<Screenshot | null>;
  pageUrl?: () => string | null;
  botProtection?: () => BotProtection | null;
  close?: () => Promise<void>;
}

interface Actor {
  persona: Persona;
  browser: PersonBrowser;
  queue: ReturnType<typeof browserQueue>;
  tools: ToolSet;
  page: "unseen" | "seen" | "stale";
}

export async function runTogether(opts: {
  model: LanguageModel;
  modelId: string;
  project: ProjectConfig;
  outcomes: Array<GoalOutcome & { persona: string }>;
  reported: Array<Pick<Finding, "kind" | "title">>;
  openBrowser: () => Promise<PersonBrowser>;
  scrubber: SecretScrubber;
  budget: Budget;
  maxSteps: number;
  emit: (e: RunEventInput) => void;
  newFindingId: () => string;
  signUpSeed: string;
  story: StoryEntry[];
  look?: boolean;
}): Promise<{ findings: Finding[]; usage: JobUsage; stoppedBy: StopReason; error?: string }> {
  const jobId = TOGETHER;
  const emit = (e: RunEventInput) => opts.emit(opts.scrubber.scrub(e));
  const people = opts.project.personas;
  const state = newSessionState([{ id: TOGETHER, instruction: "Find what breaks between the people." }]);
  const inOrder = oneAtATime();
  const actors = new Map<string, Promise<Actor>>();
  const opened: PersonBrowser[] = [];
  const queues: ReturnType<typeof browserQueue>[] = [];
  const open = async (persona: Persona): Promise<Actor> => {
    const browser = await opts.openBrowser();
    opened.push(browser);
    const queue = browserQueue(browser.tools, (ok) => {
      actor.page = ok ? "seen" : "stale";
      if (ok) noteBotProtection(state, browser.botProtection?.() ?? null, emit, jobId);
    });
    queues.push(queue);
    const session = sessionTools({
      state, emit, jobId,
      accounts: opts.project.accounts.filter((a) => a.ref === persona.accountRef),
      fillField: browser.fillField, inBrowser: queue.run,
      scrubber: opts.scrubber, newId: opts.newFindingId, pageUrl: browser.pageUrl, botProtection: browser.botProtection,
      people: people.map((p) => ({ id: p.id, name: p.name })), self: persona.id, everyStepNamed: true,
    });
    const own = persona.accountRef ? {} : ownPasswordTool({ state, fillField: browser.fillField, inBrowser: queue.run, scrubber: opts.scrubber, password: madeUpPassword(`${opts.signUpSeed}:${persona.id}`) });
    const look: ToolSet = opts.look && browser.screenshot ? { [LOOK_TOOL]: lookTool({ screenshot: () => queue.run(browser.screenshot!) }) } : {};
    const actor: Actor = { persona, browser, queue, page: "unseen", tools: { ...queue.tools, ...look, ...session, ...own } };
    return actor;
  };
  const actorFor = (persona: Persona) => {
    const known = actors.get(persona.id);
    if (known) return known;
    const pending = open(persona);
    actors.set(persona.id, pending);
    pending.catch(() => actors.delete(persona.id));
    return pending;
  };

  const usage = emptyUsage(opts.modelId);
  emit({ type: "job_started", jobId, kind: "role_session" });
  try {
    let current = await actorFor(people[0]!);
    const everyone = await (async () => {
      const withoutAccount = people.find((p) => !p.accountRef);
      return withoutAccount ? { ...current.tools, type_own_password: (await actorFor(withoutAccount)).tools.type_own_password! } : current.tools;
    })();
    const delegated: ToolSet = Object.fromEntries(
      Object.entries(everyone).map(([name, definition]) => [
        name,
        {
          ...definition,
          execute: (input: unknown, options: unknown) => inOrder(async () => {
            const own = current.tools[name];
            if (!own?.execute) return `rejected: ${current.persona.name} ${name === "type_own_password" ? "has an account; use sign_in" : "cannot do that"}`;
            state.page = current.page;
            return await own.execute(input as never, options as never);
          }),
        },
      ]),
    );
    const act_as = tool({
      description: "Switch to another person. Each person has their own browser, which stays signed in as them and keeps showing the page they left open.",
      inputSchema: z.object({ person: z.string().nullish() }),
      execute: async ({ person }) => inOrder(async () => {
        const wanted = (person ?? "").trim().toLowerCase();
        const persona = people.find((p) => p.name.toLowerCase() === wanted || p.id === wanted || p.name.split(/\s+/)[0]!.toLowerCase() === wanted);
        if (!persona) return `rejected: person: use one of ${people.map((p) => p.name).join(", ")}`;
        try {
          current = await actorFor(persona);
        } catch (err) {
          return `rejected: ${persona.name}'s browser could not be opened (${err instanceof Error ? err.message : String(err)}); you are still ${current.persona.name}`;
        }
        const at = findingUrl(current.browser.pageUrl?.());
        return `you are now ${persona.name}${at ? `, whose browser still shows ${at} as they left it` : ", in a new browser"}`;
      }),
    });
    const { goal_status: _, ...rest } = delegated;
    const tools: ToolSet = { ...rest, act_as };
    state.goals.set(TOGETHER, { goal: TOGETHER, status: "reached", note: "" });

    const { stoppedBy, error } = await runAgentLoop({
      model: opts.model,
      tools,
      instructions: togetherPrompt({
        project: opts.project, outcomes: opts.outcomes, reported: opts.reported, look: LOOK_TOOL in tools,
        story: opts.story, signUpEmail: (id) => madeUpEmail(id, `${opts.signUpSeed}:${id}`),
      }),
      status: () => {
        const left = opts.maxSteps - usage.steps;
        const notes = state.notes.length > 0 ? `\n\nYour notes:\n${state.notes.map((n) => `- ${n}`).join("\n")}` : "";
        const found = state.findings.length > 0 ? `\n\nRecorded so far:\n${state.findings.map((f) => `- ${f.title}`).join("\n")}` : "";
        return `${notes}${found}\n\nYou are ${current.persona.name}. Turn ${usage.steps + 1} of ${opts.maxSteps}.${left <= LAST_STEPS ? " Record what you have seen and not recorded yet, then call finish." : ""}`;
      },
      nudge: NUDGE,
      outageWaitsMs: OUTAGE_WAITS_MS,
      scrubber: opts.scrubber,
      budget: opts.budget,
      maxSteps: opts.maxSteps,
      usage,
      finished: () => state.finished !== null,
      crashed: () => queues.map((q) => q.crashed()).find((c) => c !== false) ?? false,
      onStep: (step, costUsd) => {
        const url = findingUrl(current.browser.pageUrl?.());
        emit({ type: "step", jobId, step: usage.steps, tool: step.toolCalls[0]?.toolName ?? null, costUsd, ...(url ? { url } : {}) });
      },
    });
    emitSafely(emit, { type: "job_finished", jobId, usage, stoppedBy, ...(error ? { error } : {}) });
    return { findings: opts.scrubber.scrub(state.findings), usage, stoppedBy, ...(error ? { error } : {}) };
  } finally {
    await closeBrowsers(opened);
  }
}
