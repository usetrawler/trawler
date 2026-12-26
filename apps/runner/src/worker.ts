import type { LanguageModel } from "ai";
import { z } from "zod";
import { type Browser, Budget, checkAccount, groupDefects, judge, triageFindings, MIN_SECRET_LENGTH, modelWithStandIn, runReplay, runRoleSession, type Screenshot, SecretScrubber, type TeamChannel } from "@usetrawler/core";
import { withProvidedAccounts } from "./provided-accounts.ts";
import { blockedRequest } from "./blocked-request.ts";
import {
  ChannelSchema, JobAssignmentSchema, MAX_EVENTS_PER_BATCH, PROTOCOL_HEADER, PROTOCOL_VERSION,
  type AccountsFile, type JobAssignment, type JobCompletion, type JobStopReason, type JobUsage, type ProjectConfig, type RunEvent, type RunEventInput,
} from "@usetrawler/protocol";

export interface LogFields {
  level?: "info" | "error";
  jobId?: string;
  runId?: string;
  kind?: string;
}

export interface WorkerDeps {
  controlPlane: string;
  runnerToken: string;
  model: (modelId: string, jobToken: string) => LanguageModel;
  openBrowser: (config: ProjectConfig, opts: { onBlocked: (url: string, cause?: string) => void; scrubber: SecretScrubber }) => Promise<Browser>;
  log: (line: string, fields?: LogFields) => void;
  report?: (message: string, fields: LogFields) => void;
  maskReportsWith?: (scrubber: SecretScrubber) => void;
  fetch?: typeof fetch;
  flushMs?: number;
  heartbeatMs?: number;
  retryBaseMs?: number;
  attempts?: number;
  claimRetryMs?: number;
  uploadWaitMs?: number;
  uploadTimeoutMs?: number;
  secrets?: string[];
  accounts?: AccountsFile;
  betweenJobs?: () => Promise<void>;
  look?: (targetUrl: string) => boolean;
  channelPollMs?: number;
  runId?: string;
}

const CLOSE_TIMEOUT_MS = 10_000;
const CHANNEL_TIMEOUT_MS = 10_000;
const CHANNEL_POLL_MS = 3000;
const UPLOAD_ATTEMPTS = 6;
const UPLOAD_TIMEOUT_MS = 30_000;
const UPLOAD_WAIT_MS = 35_000;
const MAX_ERROR = 2000;
const MAX_BATCH_BYTES = 1_500_000;

const clip = (s: string) => Array.from(s).slice(0, MAX_ERROR).join("");

class Unauthorized extends Error {}
class Refused extends Error {}
class UpgradeRequired extends Error {}

export class FatalClaim extends Error {}

const worthRetrying = (status: number) => status === 429 || (status >= 500 && status !== 501);
const timedOut = (err: unknown) => err instanceof Error && err.name === "TimeoutError";

function described(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const code = (err.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? `${err.message} (${code})` : err.message;
}

async function errorOf(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const error = (JSON.parse(text) as { error?: unknown }).error;
    return typeof error === "string" ? error : text;
  } catch {
    return text;
  }
}

const permanent = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
  });
}

async function call(deps: WorkerDeps, path: string, bearer: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const attempts = deps.attempts ?? 6;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await (deps.fetch ?? fetch)(new URL(path, deps.controlPlane), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${bearer}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
        body: JSON.stringify(body),
        signal,
      });
      if (res.status === 401) throw new Unauthorized(`the control plane refused ${path}`);
      if (res.status === 426) throw new UpgradeRequired(await errorOf(res));
      if (res.status < 500 && res.status !== 429) return res;
      last = new Error(`HTTP ${res.status} from ${path}`);
    } catch (err) {
      if (err instanceof Unauthorized || err instanceof UpgradeRequired || signal?.aborted) throw err;
      last = err;
    }
    if (i < attempts - 1) await pause((deps.retryBaseMs ?? 500) * 2 ** i * (0.5 + Math.random()), signal);
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export function channelFor(deps: WorkerDeps, job: JobAssignment): TeamChannel {
  let othersWorking: boolean | undefined;
  const fetchOnce = async (afterId: number) => {
    const url = new URL(`/api/runner/jobs/${encodeURIComponent(job.jobId)}/channel?${new URLSearchParams({ after: String(afterId) })}`, deps.controlPlane);
    const res = await (deps.fetch ?? fetch)(url, {
      headers: { authorization: `Bearer ${job.token}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      signal: AbortSignal.timeout(CHANNEL_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from the channel`);
    const channel = ChannelSchema.parse(await res.json());
    othersWorking = channel.othersWorking;
    return channel.messages;
  };
  return {
    read: async (afterId, waitSeconds = 0) => {
      const deadline = Date.now() + waitSeconds * 1000;
      for (;;) {
        const messages = await fetchOnce(afterId);
        if (messages.length > 0 || othersWorking === false || Date.now() >= deadline) return messages;
        await pause(Math.min(deps.channelPollMs ?? CHANNEL_POLL_MS, deadline - Date.now()));
      }
    },
    othersWorking: () => othersWorking,
  };
}

class JobEvents {
  #seq = 0;
  #queue: RunEvent[] = [];
  #timer: NodeJS.Timeout | undefined;
  #flushing: Promise<void> = Promise.resolve();
  finished?: Extract<RunEvent, { type: "job_finished" }>;
  cancelled = false;
  failure?: Error;

  #heartbeat: NodeJS.Timeout;

  constructor(private deps: WorkerDeps, private job: JobAssignment, private onCancel: () => void) {
    this.#heartbeat = setInterval(() => void this.flush(true), deps.heartbeatMs ?? 120_000);
  }

  stop() {
    clearInterval(this.#heartbeat);
  }

  emit = (e: RunEventInput) => {
    if (this.failure) return;
    const event = { ...e, jobId: this.job.jobId, seq: ++this.#seq, at: new Date().toISOString() } as RunEvent;
    if (event.type === "job_finished") {
      if (event.error) event.error = clip(event.error);
      this.finished = event;
    }
    this.#queue.push(event);
    this.#timer ??= setTimeout(() => void this.flush(), this.deps.flushMs ?? 1000);
  };

  flush(beat = false): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#flushing = this.#flushing.then(async () => {
      if (this.failure) return;
      let sendEmpty = beat && this.#queue.length === 0;
      while (this.#queue.length > 0 || sendEmpty) {
        sendEmpty = false;
        const batch = this.#nextBatch();
        const res = await call(this.deps, `/api/jobs/${this.job.jobId}/events`, this.job.token, { events: batch });
        if (!res.ok) throw new Error(`the control plane rejected events: HTTP ${res.status} ${(await res.text()).slice(0, 500)}`);
        this.#queue.splice(0, batch.length);
        const { cancel } = (await res.json()) as { cancel: boolean };
        if (cancel && !this.cancelled) {
          this.cancelled = true;
          this.onCancel();
        }
      }
    }).catch((err: unknown) => {
      this.failure = err instanceof Error ? err : new Error(String(err));
      this.#queue = [];
      this.onCancel();
    });
    return this.#flushing;
  }

  #nextBatch(): RunEvent[] {
    let bytes = 0;
    let n = 0;
    while (n < this.#queue.length && n < MAX_EVENTS_PER_BATCH) {
      bytes += Buffer.byteLength(JSON.stringify(this.#queue[n]));
      if (n > 0 && bytes > MAX_BATCH_BYTES) break;
      n++;
    }
    return this.#queue.slice(0, n);
  }
}

class Screenshots {
  #pending: Promise<void>[] = [];
  #uploading = 0;
  #stopped = false;
  #dropped = new AbortController();

  constructor(private deps: WorkerDeps, private job: JobAssignment, private warn: (line: string) => void) {}

  keep = (findingId: string, shot: Screenshot) => {
    if (this.#stopped) return;
    this.#uploading++;
    this.#pending.push(this.#upload(findingId, shot)
      .catch((err: unknown) => {
        if (!this.#stopped) this.warn(`the screenshot of ${findingId} could not be uploaded: ${described(err)}`);
      })
      .finally(() => this.#uploading--));
  };

  stop() {
    this.#stopped = true;
    this.#dropped.abort();
  }

  async #upload(findingId: string, shot: Screenshot): Promise<void> {
    const url = new URL(`/api/jobs/${this.job.jobId}/artifacts?${new URLSearchParams({ kind: "screenshot", finding: findingId })}`, this.deps.controlPlane);
    const started = Date.now();
    let last: unknown;
    for (let i = 0; i < UPLOAD_ATTEMPTS; i++) {
      try {
        const res = await (this.deps.fetch ?? fetch)(url, {
          method: "POST",
          headers: { "content-type": shot.contentType, authorization: `Bearer ${this.job.token}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
          body: shot.bytes,
          signal: AbortSignal.any([AbortSignal.timeout(this.deps.uploadTimeoutMs ?? UPLOAD_TIMEOUT_MS), this.#dropped.signal]),
        });
        if (res.ok) return void (await res.body?.cancel());
        const failure = `HTTP ${res.status} ${(await res.text()).slice(0, 300)}`;
        if (!worthRetrying(res.status)) throw new Refused(failure);
        last = new Error(failure);
      } catch (err) {
        if (err instanceof Refused || timedOut(err) || this.#stopped) throw err;
        last = err;
      }
      const wait = (this.deps.retryBaseMs ?? 500) * 2 ** i * (0.5 + Math.random());
      if (i === UPLOAD_ATTEMPTS - 1 || Date.now() - started + wait > (this.deps.uploadWaitMs ?? UPLOAD_WAIT_MS)) break;
      await pause(wait, this.#dropped.signal);
    }
    throw last instanceof Error ? last : new Error(String(last));
  }

  async finish(signal?: AbortSignal): Promise<void> {
    const waited = new AbortController();
    try {
      await Promise.race([Promise.all(this.#pending), pause(this.deps.uploadWaitMs ?? UPLOAD_WAIT_MS, AbortSignal.any([waited.signal, ...(signal ? [signal] : [])]))]);
    } finally {
      waited.abort();
    }
    if (this.#uploading > 0) this.warn(`${this.#uploading} screenshot${this.#uploading === 1 ? " was" : "s were"} still uploading when the job finished, so ${this.#uploading === 1 ? "it was" : "they were"} dropped`);
    this.stop();
  }
}

const zeroUsage = (model: string): JobUsage => ({ model, inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0 });

async function withBrowser<T>(deps: WorkerDeps, config: ProjectConfig, scrubber: SecretScrubber, events: JobEvents, jobId: string, fn: (b: Browser) => Promise<T>): Promise<T> {
  const browser = await deps.openBrowser(config, { scrubber, onBlocked: (url, cause) => events.emit(scrubber.scrub(blockedRequest(jobId, url, cause))) });
  try {
    return await fn(browser);
  } finally {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([browser.close().catch(() => undefined), new Promise((r) => (timer = setTimeout(r, CLOSE_TIMEOUT_MS)))]);
    clearTimeout(timer);
  }
}

async function run(deps: WorkerDeps, job: JobAssignment, events: JobEvents, budget: Budget, scrubber: SecretScrubber, screenshots: Screenshots): Promise<JobCompletion> {
  const { config } = job;
  const modelFor = (modelId: string) => modelWithStandIn(modelId, (id) => deps.model(id, job.token));
  if (job.kind === "account_check") {
    if (!job.accountRef) throw new Error("the account check names no account");
    const accountRef = job.accountRef;
    const { signIn, usage, stoppedBy, error } = await withBrowser(deps, config, scrubber, events, job.jobId, (b) =>
      checkAccount({
        model: modelFor(job.agentModel), modelId: job.agentModel, project: config, accountRef,
        browserTools: b.tools, fillField: b.fillField, scrubber, budget, maxSteps: job.maxSteps, emit: events.emit,
      }),
    );
    return { usage, stoppedBy, signIn, ...(error ? { error: clip(error) } : {}) };
  }
  if (job.kind === "role_session") {
    const persona = config.personas.find((p) => p.id === job.personaKey);
    if (!persona) throw new Error(`persona ${job.personaKey} is not in the project`);
    let n = 0;
    const { result, usage } = await withBrowser(deps, config, scrubber, events, job.jobId, (b) =>
      runRoleSession({
        model: modelFor(job.agentModel), modelId: job.agentModel, persona, project: config, browserTools: b.tools, fillField: b.fillField, accountForm: b.accountForm?.bind(b),
        scrubber, budget, maxSteps: job.maxSteps, emit: events.emit, newFindingId: () => (job.turn ? `t${job.turn}f${++n}` : `f${++n}`),
        screenshot: () => b.screenshot(), keepScreenshot: screenshots.keep, pageUrl: () => b.pageUrl(), botProtection: () => b.botProtection?.() ?? null,
        goalIds: job.goalIds, story: job.story, signUpSeed: job.signUpSeed, returning: job.returning, notBugs: job.notBugs, look: deps.look?.(config.targetUrl),
        ...(job.conversation ? { conversation: { peers: job.conversation.peers, channel: channelFor(deps, job) } } : {}),
      }),
    );
    return { usage, stoppedBy: result.stoppedBy, ...(result.error ? { error: clip(result.error) } : {}) };
  }
  if (job.kind === "group") {
    if (!job.defects) throw new Error("the group job names no defects");
    const { groups, knownNotBugs, usage, stoppedBy, error } = await groupDefects({ model: modelFor(job.judgeModel), modelId: job.judgeModel, defects: job.defects, notBugs: job.notBugs, scrubber, budget, emit: events.emit });
    return { usage, stoppedBy, ...(groups ? { groups } : {}), ...(knownNotBugs.length > 0 ? { knownNotBugs } : {}), ...(error ? { error: clip(error) } : {}) };
  }
  if (job.kind === "triage") {
    if (!job.defects || !config.setup) throw new Error("the triage job names no findings or no setup");
    const { knownLimits, usage, stoppedBy, error } = await triageFindings({ model: modelFor(job.judgeModel), modelId: job.judgeModel, defects: job.defects, setup: config.setup, brief: config.brief, scrubber, budget, emit: events.emit });
    return { usage, stoppedBy, ...(knownLimits.length > 0 ? { knownLimits } : {}), ...(error ? { error: clip(error) } : {}) };
  }
  if (!job.finding) throw new Error("the job has no finding");
  const finding = job.finding;
  if (job.kind === "replay") {
    const { observation, usage } = await withBrowser(deps, config, scrubber, events, job.jobId, (b) =>
      runReplay({
        model: modelFor(job.agentModel), modelId: job.agentModel, finding, project: config, accountRef: job.accountRef,
        browserTools: b.tools, fillField: b.fillField, scrubber, budget, maxSteps: job.maxSteps, emit: events.emit,
        screenshot: () => b.screenshot(), keepScreenshot: screenshots.keep, botProtection: () => b.botProtection?.() ?? null, captcha: () => b.captcha?.() ?? null, look: deps.look?.(config.targetUrl),
        openBrowser: () => deps.openBrowser(config, { scrubber, onBlocked: (url, cause) => events.emit(scrubber.scrub(blockedRequest(job.jobId, url, cause))) }),
      }),
    );
    return { usage, stoppedBy: events.finished?.stoppedBy ?? "error", observation, ...(events.finished?.error ? { error: clip(events.finished.error) } : {}) };
  }
  if (!job.observation) throw new Error("the judge job has no observation");
  const { usage } = await judge({ model: modelFor(job.judgeModel), modelId: job.judgeModel, finding, observation: job.observation, brief: config.brief, scrubber, budget, emit: events.emit });
  return { usage, stoppedBy: events.finished?.stoppedBy ?? "done", ...(events.finished?.error ? { error: clip(events.finished.error) } : {}) };
}

function withRunnerSecrets(deps: WorkerDeps, scrubber: SecretScrubber): SecretScrubber {
  for (const secret of [deps.runnerToken, ...(deps.secrets ?? [])]) {
    if (secret.length >= MIN_SECRET_LENGTH) scrubber.add(secret, { reachesBrowser: false });
  }
  return scrubber;
}

function runnerScrubber(deps: WorkerDeps, config: ProjectConfig): SecretScrubber {
  return withRunnerSecrets(deps, SecretScrubber.forProject(config));
}

function problem(deps: WorkerDeps, message: string, fields: LogFields = {}): void {
  deps.log(message, { ...fields, level: "error" });
  deps.report?.(message, fields);
}

async function complete(deps: WorkerDeps, job: { jobId: string; token: string }, completion: JobCompletion): Promise<void> {
  const res = await call(deps, `/api/jobs/${job.jobId}/complete`, job.token, completion);
  if (!res.ok) throw new Error(`the control plane rejected the completion: HTTP ${res.status} ${(await res.text()).slice(0, 500)}`);
}

async function assignment(deps: WorkerDeps, res: Response): Promise<JobAssignment | null> {
  const body: unknown = await res.json();
  const parsed = JobAssignmentSchema.safeParse(body);
  if (parsed.success) return parsed.data;
  const ids = z.object({ jobId: z.string().uuid(), token: z.string().min(16) }).safeParse(body);
  const reason = `this runner cannot read the job: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
  problem(deps, withRunnerSecrets(deps, new SecretScrubber()).scrub(reason), ids.success ? { jobId: ids.data.jobId } : {});
  if (ids.success) await complete(deps, ids.data, { usage: zeroUsage(""), stoppedBy: "error", error: clip(reason) }).catch(() => undefined);
  return null;
}

export async function workOnce(deps: WorkerDeps, signal?: AbortSignal): Promise<"idle" | "done"> {
  let res: Response;
  try {
    res = await call(deps, "/api/runner/claim", deps.runnerToken, deps.runId ? { run: deps.runId } : {}, signal);
  } catch (err) {
    if (signal?.aborted) return "idle";
    if (err instanceof Unauthorized) throw new FatalClaim("the control plane does not know this runner (HTTP 401); check the token the runner was started with");
    if (err instanceof UpgradeRequired) throw new FatalClaim(`this runner is too old for the control plane (HTTP 426): ${err.message}`);
    throw err;
  }
  if (res.status === 204) return "idle";
  if (!res.ok && permanent(res.status)) throw new FatalClaim(`the control plane refuses this runner's claims (HTTP ${res.status}): ${(await errorOf(res)).slice(0, 200)}`);
  if (!res.ok) throw new Error(`claim failed: HTTP ${res.status}`);
  let job: JobAssignment | null;
  try {
    job = await assignment(deps, res);
  } catch (err) {
    if (signal?.aborted) return "idle";
    throw err;
  }
  if (!job) return "done";
  const withAccounts = withProvidedAccounts(job, deps.accounts);
  if ("missing" in withAccounts) {
    const reason = `${withAccounts.missing} signs in with an account from the CI job, but this runner has none for ${withAccounts.missing}; add it to the file given to trawler-ci --accounts, under that exact name`;
    problem(deps, reason, { jobId: job.jobId, runId: job.runId, kind: job.kind });
    await complete(deps, job, { usage: zeroUsage(job.agentModel), stoppedBy: "error", error: reason }).catch(() => undefined);
    return "done";
  }
  job = withAccounts.job;
  const scrubber = runnerScrubber({ ...deps, secrets: [...(deps.secrets ?? []), job.token] }, job.config);
  deps.maskReportsWith?.(scrubber);
  const ids: LogFields = { jobId: job.jobId, runId: job.runId, kind: job.kind };
  const note = (line: string) => deps.log(scrubber.scrub(line), { ...ids, level: "info" });
  const fail = (line: string) => problem(deps, scrubber.scrub(line), ids);
  const warn = (line: string) => deps.log(scrubber.scrub(line), { ...ids, level: "error" });
  note(`${job.kind} ${job.jobId} started`);
  const budget = new Budget(Math.max(job.budgetUsd, 1e-6));
  if (job.budgetUsd <= 0) budget.add(1e-6);
  const screenshots = new Screenshots(deps, job, warn);
  const events = new JobEvents(deps, job, () => {
    screenshots.stop();
    budget.add(budget.limitUsd);
  });
  let released: Promise<boolean> | undefined;
  const handOver = () => {
    screenshots.stop();
    released ??= call(deps, `/api/jobs/${job.jobId}/release`, job.token, {})
      .then((r) => r.ok)
      .catch(() => false);
    budget.add(budget.limitUsd);
  };
  if (signal?.aborted) handOver();
  else signal?.addEventListener("abort", handOver, { once: true });
  let completion: JobCompletion = { usage: zeroUsage(job.agentModel), stoppedBy: "budget" };
  if (!released) {
    try {
      await deps.betweenJobs?.().catch((err) => {
        throw new Error(`the runner could not clear what the last job's browser left, so this job did not start: ${err instanceof Error ? err.message : String(err)}`);
      });
      completion = await run(deps, job, events, budget, scrubber, screenshots);
      if (events.cancelled && completion.stoppedBy !== "error") completion = { ...completion, stoppedBy: "budget" };
    } catch (err) {
      completion = { usage: zeroUsage(job.agentModel), stoppedBy: "error", error: clip(scrubber.scrub(err instanceof Error ? err.message : String(err))) };
    } finally {
      await deps.betweenJobs?.().catch((err) => warn(`${job.kind} ${job.jobId}: what its browser left could not be cleared: ${err instanceof Error ? err.message : String(err)}`));
    }
  }
  signal?.removeEventListener("abort", handOver);
  if (released) {
    events.stop();
    const handedOver = await released;
    if (handedOver) note(`${job.kind} ${job.jobId} handed back to the queue because the runner is stopping`);
    else fail(`${job.kind} ${job.jobId} could not be handed back; it will be retried when its lease expires`);
    return "done";
  }
  await screenshots.finish(signal);
  events.stop();
  await events.flush();
  if (events.failure) {
    warn(`${job.kind} ${job.jobId} could not report events: ${events.failure.message}`);
    const reported = `the runner could not report events: ${scrubber.scrub(events.failure.message)}`;
    completion = { ...completion, stoppedBy: "error", error: clip(completion.error ? `${reported}; ${completion.error}` : reported) };
  }
  try {
    await complete(deps, job, completion);
    (completion.stoppedBy === "error" ? fail : note)(`${job.kind} ${job.jobId} finished (${completion.stoppedBy})${completion.error ? `: ${completion.error}` : ""}`);
  } catch (err) {
    fail(`${job.kind} ${job.jobId} could not report back: ${err instanceof Error ? err.message : String(err)}`);
  }
  return "done";
}

export async function workLoop(deps: WorkerDeps, signal: AbortSignal): Promise<void> {
  const scrubber = withRunnerSecrets(deps, new SecretScrubber());
  let reportedSinceLastClaim = false;
  while (!signal.aborted) {
    try {
      await workOnce(deps, signal);
      reportedSinceLastClaim = false;
    } catch (err) {
      if (err instanceof FatalClaim) {
        const fatal = scrubber.scrub(`claim failed for good, the runner is stopping: ${err.message}`);
        deps.log(fatal, { level: "error" });
        deps.report?.(fatal, {});
        throw err;
      }
      const message = scrubber.scrub(`claim failed: ${err instanceof Error ? err.message : String(err)}`);
      deps.log(message, { level: "error" });
      if (!reportedSinceLastClaim) deps.report?.(message, {});
      reportedSinceLastClaim = true;
      await pause(deps.claimRetryMs ?? 5000, signal);
    }
  }
}
