import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, RetryError, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware, type ModelMessage, type SystemModelMessage } from "ai";
import { JOB_STOPPED, standInFor, type JobUsage } from "@usetrawler/protocol";

type LanguageModelV4 = Parameters<typeof wrapLanguageModel>[0]["model"] & { doGenerate: ReturnType<typeof wrapLanguageModel>["doGenerate"] };
type OpenRouterOptions = { provider?: Record<string, unknown> } & Record<string, unknown>;

const PROVIDER_PREFERENCES = { data_collection: "deny" } as const;

const denyDataCollection: LanguageModelMiddleware = {
  specificationVersion: "v4",
  transformParams: async ({ params }) => {
    const openrouter = (params.providerOptions?.openrouter ?? {}) as OpenRouterOptions;
    return {
      ...params,
      providerOptions: {
        ...params.providerOptions,
        openrouter: {
          ...openrouter,
          usage: { include: true },
          provider: { ...PROVIDER_PREFERENCES, ...openrouter.provider, ...PROVIDER_PREFERENCES },
        },
      },
    };
  },
};

export function fetchWithin(timeoutMs: number, fetchImpl: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const res = await fetchImpl(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
      const body = await res.arrayBuffer();
      return new Response(body.byteLength > 0 ? body : null, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (err) {
      if (!timeout.aborted || init?.signal?.aborted) throw err;
      // AI SDK quirk: it retries a failed connection, but not a TimeoutError.
      throw new TypeError("fetch failed", { cause: new Error(`no full answer within ${Math.round(timeoutMs / 1000)} s`) });
    }
  };
}

export function createModel(opts: { modelId: string; apiKey: string; baseURL?: string; fetch?: typeof globalThis.fetch }) {
  const provider = createOpenRouter({ apiKey: opts.apiKey, baseURL: opts.baseURL, fetch: opts.fetch, compatibility: "strict" });
  return wrapLanguageModel({
    model: provider(opts.modelId),
    middleware: denyDataCollection,
  });
}

export const DECLINED = "content-filter";

const cannotUseThatModel = (err: unknown) => {
  const last = lastAttempt(err);
  return APICallError.isInstance(last) && (last.statusCode === 400 || last.statusCode === 403 || last.statusCode === 404);
};

export function withStandIn(model: LanguageModel, standIn: LanguageModel | undefined): LanguageModel {
  if (!standIn || typeof model === "string" || typeof standIn === "string") return model;
  let tookOver = false;
  let declined: Awaited<ReturnType<LanguageModelV4["doGenerate"]>> | null = null;
  return wrapLanguageModel({
    model: model as LanguageModelV4,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate, params }) => {
        if (!tookOver) {
          const answer = await doGenerate();
          if (answer.finishReason.unified !== DECLINED) return answer;
          declined = answer;
          tookOver = true;
        }
        const own = declined;
        const answer = await Promise.resolve((standIn as LanguageModelV4).doGenerate(params)).catch((err: unknown) => {
          if (own && cannotUseThatModel(err)) return null;
          throw err;
        });
        declined = null;
        if (!answer) {
          tookOver = false;
          return own!;
        }
        const add = (a: number | undefined, b: number | undefined) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
        return {
          ...answer,
          usage: {
            ...answer.usage,
            inputTokens: { ...answer.usage.inputTokens, total: add(own?.usage.inputTokens.total, answer.usage.inputTokens.total) },
            outputTokens: { ...answer.usage.outputTokens, total: add(own?.usage.outputTokens.total, answer.usage.outputTokens.total) },
          },
          providerMetadata: {
            ...answer.providerMetadata,
            openrouter: { ...answer.providerMetadata?.openrouter, usage: { cost: (own ? stepCost(own) : 0) + stepCost(answer) } },
            trawler: { standIn: standIn.modelId },
          },
        };
      },
    },
  });
}

export function modelWithStandIn(modelId: string, create: (modelId: string) => LanguageModel): LanguageModel {
  const other = standInFor(modelId);
  return withStandIn(create(modelId), other === undefined ? undefined : create(other));
}

const needsCacheMarks = (model: LanguageModel) => /^(~?anthropic\/|claude-)/.test(typeof model === "string" ? model : model.modelId);

type ProviderOptions = ModelMessage["providerOptions"];

const CACHED = { openrouter: { cacheControl: { type: "ephemeral" } } };

const marked = <T extends { providerOptions?: ProviderOptions }>(part: T): T => ({ ...part, providerOptions: { ...part.providerOptions, openrouter: { ...part.providerOptions?.openrouter, ...CACHED.openrouter } } });

const cachedUpTo = (m: ModelMessage): ModelMessage => (m.role === "tool" ? { ...m, content: m.content.map((part, i) => (part.type === "tool-result" && i === m.content.length - 1 ? marked(part) : part)) } : marked(m));

export function cachedTurn(model: LanguageModel, turn: { fixed: string; changing: string; messages: ModelMessage[]; settled: number }): { instructions: string | SystemModelMessage; messages: ModelMessage[] } {
  if (!needsCacheMarks(model)) return { instructions: turn.fixed + turn.changing, messages: turn.messages };
  const last = turn.messages.slice(0, turn.settled).findLastIndex((m) => m.role !== "assistant");
  return {
    instructions: { role: "system", content: turn.fixed, providerOptions: CACHED },
    messages: [...turn.messages.map((m, i) => (i === last ? cachedUpTo(m) : m)), { role: "user", content: turn.changing.trim() }],
  };
}

function nonNegativeCost(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

export function stepCost(step: { providerMetadata?: Record<string, unknown> }): number {
  const usage = (step.providerMetadata?.openrouter as { usage?: { cost?: unknown; costDetails?: { upstreamInferenceCost?: unknown } } } | undefined)?.usage;
  const charged = nonNegativeCost(usage?.cost);
  const upstream = nonNegativeCost(usage?.costDetails?.upstreamInferenceCost);
  return upstream > charged ? charged + upstream : charged;
}

export class Budget {
  #spent = 0;
  constructor(readonly limitUsd: number, readonly whole?: Budget) {
    if (!Number.isFinite(limitUsd) || limitUsd <= 0) throw new RangeError(`budget limit must be a positive number, got ${limitUsd}`);
  }
  add(usd: number): void {
    if (!Number.isFinite(usd) || usd < 0) throw new RangeError(`cost must be a non-negative number, got ${usd}`);
    this.#spent += usd;
    this.whole?.add(usd);
  }
  part(share: number): Budget {
    return new Budget((this.limitUsd - this.#spent) * share, this);
  }
  get spent(): number {
    return this.#spent;
  }
  get exceeded(): boolean {
    return this.#spent >= this.limitUsd - 1e-9 || this.whole?.exceeded === true;
  }
}

export function tallyStep(
  usage: JobUsage,
  budget: Budget,
  step: { providerMetadata?: Record<string, unknown>; usage: { inputTokens?: number; outputTokens?: number } },
): number {
  const cost = stepCost(step);
  budget.add(cost);
  const standIn = step.providerMetadata?.trawler as { standIn?: unknown } | undefined;
  if (typeof standIn?.standIn === "string") usage.model = standIn.standIn;
  usage.steps += 1;
  usage.costUsd += cost;
  usage.inputTokens += step.usage.inputTokens ?? 0;
  usage.outputTokens += step.usage.outputTokens ?? 0;
  return cost;
}

const lastAttempt = (err: unknown) => (RetryError.isInstance(err) ? err.lastError : err);

export function stoppedByRun(err: unknown): boolean {
  const last = lastAttempt(err);
  return APICallError.isInstance(last) && last.statusCode === 402 && (last.data as { error?: { type?: unknown } } | undefined)?.error?.type === JOB_STOPPED;
}

export function providerUnreachable(err: unknown): boolean {
  const last = lastAttempt(err);
  return APICallError.isInstance(last) && last.isRetryable && !stoppedByRun(err);
}

export function failureMessage(err: unknown): string {
  const last = lastAttempt(err);
  const message = last instanceof Error ? last.message : String(last);
  if (!message) return err instanceof Error ? err.message : String(err);
  return RetryError.isInstance(err) && err.reason === "maxRetriesExceeded" ? `${message} (after ${err.errors.length} attempts)` : message;
}
