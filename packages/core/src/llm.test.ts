import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { APICallError, generateText, RetryError, streamText } from "ai";
import { expect, test } from "vitest";
import { ANSWER_UNUSABLE, JOB_STOPPED } from "@usetrawler/protocol";
import { Budget, cachedTurn, createModel, failureMessage, fetchWithin, providerUnreachable, stoppedByRun, stepCost, tallyStep, withStandIn } from "./llm.ts";
import { declines, proxyRefusal, scriptedModel, text, toolCall } from "./testing.ts";

test("stepCost reads OpenRouter usage accounting", () => {
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: 0.0012 } } } })).toBeCloseTo(0.0012, 10);
});

test("stepCost is zero when the provider reports nothing", () => {
  expect(stepCost({})).toBe(0);
  expect(stepCost({ providerMetadata: { openrouter: { usage: {} } } })).toBe(0);
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: "0.5" } } } })).toBe(0);
});

test("stepCost adds the upstream provider cost for BYOK requests", () => {
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: 0.95, costDetails: { upstreamInferenceCost: 19 } } } } })).toBeCloseTo(19.95, 10);
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: 0, costDetails: { upstreamInferenceCost: 0.02 } } } } })).toBeCloseTo(0.02, 10);
});

test("stepCost does not double-count when upstream cost equals the charge", () => {
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: 0.0001102, costDetails: { upstreamInferenceCost: 0.0001102 } } } } })).toBeCloseTo(0.0001102, 10);
});

test("stepCost over-counts rather than under-counts when OpenRouter sells below the upstream price", () => {
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: 0.8, costDetails: { upstreamInferenceCost: 1 } } } } })).toBeCloseTo(1.8, 10);
});

test("stepCost ignores negative and non-finite values", () => {
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: Number.NaN } } } })).toBe(0);
  expect(stepCost({ providerMetadata: { openrouter: { usage: { cost: -1 } } } })).toBe(0);
});

test("budget refuses costs that would disable it", () => {
  const b = new Budget(1);
  expect(() => b.add(Number.NaN)).toThrow(RangeError);
  expect(() => b.add(-10)).toThrow(RangeError);
  expect(b.spent).toBe(0);
});

test("budget refuses a limit that is not a positive number", () => {
  expect(() => new Budget(0)).toThrow(RangeError);
  expect(() => new Budget(Number.NaN)).toThrow(RangeError);
});

test("budget treats float sums that land a hair under the limit as reached", () => {
  const b = new Budget(1);
  for (let i = 0; i < 10; i++) b.add(0.1);
  expect(b.spent).toBeLessThan(1);
  expect(b.exceeded).toBe(true);
});

test("budget trips once spend reaches the limit", () => {
  const b = new Budget(1);
  b.add(0.6);
  expect(b.exceeded).toBe(false);
  b.add(0.4);
  expect(b.exceeded).toBe(true);
  expect(b.spent).toBeCloseTo(1, 10);
});

const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

async function fakeOpenRouter(url: RequestInfo | URL, init?: RequestInit) {
  const body = JSON.parse(String(init?.body));
  calls.push({ url: String(url), body });
  if (body.stream) {
    const sse = [
      { id: "gen-1", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }] },
      { id: "gen-1", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4, cost: 0.00002 } },
    ].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
  return new Response(
    JSON.stringify({
      id: "gen-1",
      model: "deepseek/deepseek-v4.1-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4, cost: 0.00002 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

test("createModel keeps data_collection deny when a call passes its own provider options", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "m", apiKey: "k", fetch: fakeOpenRouter });
  await generateText({ model, prompt: "hello", providerOptions: { openrouter: { provider: { order: ["deepinfra"] } } } });
  expect(calls[0]!.body).toMatchObject({ provider: { order: ["deepinfra"], data_collection: "deny" }, usage: { include: true } });
});

test("createModel keeps usage accounting on when a call tries to turn it off", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "m", apiKey: "k", fetch: fakeOpenRouter });
  await generateText({ model, prompt: "hello", providerOptions: { openrouter: { usage: { include: false }, provider: { data_collection: "allow" } } } });
  expect(calls[0]!.body).toMatchObject({ usage: { include: true }, provider: { data_collection: "deny" } });
});

test("createModel talks to a custom base URL such as our proxy", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "m", apiKey: "k", baseURL: "https://proxy.local/llm/v1/", fetch: fakeOpenRouter });
  await generateText({ model, prompt: "hello" });
  expect(calls[0]!.url).toBe("https://proxy.local/llm/v1/chat/completions");
});

test("createModel asks for usage in streamed responses and reads their cost", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "m", apiKey: "k", fetch: fakeOpenRouter });
  const result = streamText({ model, prompt: "hello" });
  await result.consumeStream();
  expect(calls[0]!.body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  expect(stepCost((await result.steps)[0]!)).toBeCloseTo(0.00002, 10);
});

test("createModel sends usage accounting and data_collection deny to OpenRouter", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "deepseek/deepseek-v4.1-flash", apiKey: "k", fetch: fakeOpenRouter });
  const result = await generateText({ model, prompt: "hello" });
  expect(calls[0]!.body).toMatchObject({ model: "deepseek/deepseek-v4.1-flash", usage: { include: true }, provider: { data_collection: "deny" } });
  expect(stepCost(result.steps[0]!)).toBeCloseTo(0.00002, 10);
});

test("scriptedModel plays one response per step and reports the configured cost", async () => {
  const model = scriptedModel([toolCall("echo", { v: 1 }), text("done")], 0.25);
  const r1 = await generateText({ model, prompt: "a" });
  expect(r1.toolCalls[0]?.toolName).toBe("echo");
  expect(stepCost(r1.steps[0]!)).toBe(0.25);
  const r2 = await generateText({ model, prompt: "b" });
  expect(r2.text).toBe("done");
  expect(model.doGenerateCalls).toHaveLength(2);
});

test("scriptedModel gives every tool call its own id", async () => {
  const model = scriptedModel([toolCall("a", {}), toolCall("b", {})]);
  const r1 = await generateText({ model, prompt: "x" });
  const r2 = await generateText({ model, prompt: "y" });
  expect(r1.toolCalls[0]?.toolCallId).not.toBe(r2.toolCalls[0]?.toolCallId);
});

test("scriptedModel fails loudly once its script is exhausted", async () => {
  const model = scriptedModel([text("only")]);
  await generateText({ model, prompt: "a" });
  await expect(generateText({ model, prompt: "b" })).rejects.toThrow(/only 1 responses; call 2 has none/);
});

test("tallyStep adds one step's tokens and cost to the usage and the budget", async () => {
  const { tallyStep } = await import("./llm.ts");
  const usage = { model: "m", inputTokens: 1, outputTokens: 2, costUsd: 0.5, steps: 1 };
  const budget = new Budget(10);
  const cost = tallyStep(usage, budget, { providerMetadata: { openrouter: { usage: { cost: 0.25 } } }, usage: { inputTokens: 100, outputTokens: 20 } });
  expect(cost).toBeCloseTo(0.25, 10);
  expect(usage).toEqual({ model: "m", inputTokens: 101, outputTokens: 22, costUsd: 0.75, steps: 2 });
  expect(budget.spent).toBeCloseTo(0.25, 10);
});

async function refusal(status: number, error: Record<string, unknown>, before: Response[] = []) {
  const model = createModel({ modelId: "m", apiKey: "k", baseURL: "https://cp.test/api/llm/v1", fetch: async () => before.shift() ?? new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } }) });
  return generateText({ model, prompt: "hello" }).then(() => expect.unreachable("the call was refused"), (err: unknown) => err);
}

const busy = () => new Response(JSON.stringify({ error: { code: 429, message: "one model call at a time per job" } }), { status: 429, headers: { "content-type": "application/json", "retry-after-ms": "1" } });

test("only a 402 the proxy marks as the job being stopped counts as the budget running out", async () => {
  expect(stoppedByRun(await refusal(402, { code: 402, message: "the run has spent its budget", type: JOB_STOPPED }))).toBe(true);
  expect(stoppedByRun(await refusal(402, { code: 402, message: "the run is no longer active", type: JOB_STOPPED }))).toBe(true);
  const keyRefused = await refusal(402, { code: 402, message: "the provider refused the workspace key; an owner or admin can replace it in Settings" });
  expect(stoppedByRun(keyRefused)).toBe(false);
  expect((keyRefused as Error).message).toBe("the provider refused the workspace key; an owner or admin can replace it in Settings");
  expect(stoppedByRun(await refusal(402, { code: 402, message: "Insufficient credits. Add more using https://openrouter.ai/settings/credits" }))).toBe(false);
  expect(stoppedByRun(await refusal(400, { code: 400, message: "bad request", type: JOB_STOPPED }))).toBe(false);
});

test("a refusal that comes back on a retried call keeps its meaning and its reason", async () => {
  const stopped = await refusal(402, { code: 402, message: "the run is no longer active", type: JOB_STOPPED }, [busy()]);
  expect(RetryError.isInstance(stopped)).toBe(true);
  expect(stoppedByRun(stopped)).toBe(true);
  const keyRefused = await refusal(402, { code: 402, message: "the provider refused the workspace key; an owner or admin can replace it in Settings" }, [busy()]);
  expect(stoppedByRun(keyRefused)).toBe(false);
  expect(failureMessage(keyRefused)).toBe("the provider refused the workspace key; an owner or admin can replace it in Settings");
});

test("a job_stopped refusal on the last allowed attempt still stops the job", async () => {
  expect(stoppedByRun(await refusal(402, { code: 402, message: "the run has spent its budget", type: JOB_STOPPED }, [busy(), busy()]))).toBe(true);
});

test("a failure whose last attempt has no message keeps the retry's own wording", async () => {
  const silent = () => new Response("", { status: 502, headers: { "retry-after-ms": "1" } });
  const err = await refusal(502, {}, [silent(), silent(), silent()]);
  expect(failureMessage(err)).toMatch(/^Failed after 3 attempts/);
});

test("a failure that outlasts every retry says how many attempts were made", async () => {
  const unreachable = () => new Response(JSON.stringify({ error: { code: 502, message: "the provider could not be reached" } }), { status: 502, headers: { "content-type": "application/json", "retry-after-ms": "1" } });
  const err = await refusal(502, { code: 502, message: "the provider could not be reached" }, [unreachable(), unreachable()]);
  expect(stoppedByRun(err)).toBe(false);
  expect(failureMessage(err)).toBe("the provider could not be reached (after 3 attempts)");
});

test("a 402 without a readable body is not taken for the budget", async () => {
  const model = createModel({ modelId: "m", apiKey: "k", baseURL: "https://cp.test/api/llm/v1", fetch: async () => new Response("<html>Payment Required</html>", { status: 402, headers: { "content-type": "text/html" } }) });
  const err = await generateText({ model, prompt: "hello" }).then(() => expect.unreachable("the call was refused"), (e: unknown) => e);
  expect(stoppedByRun(err)).toBe(false);
});

test("an answer the proxy could not use is not asked for again, since it would be refused the same way, while a provider that could not be reached still is", async () => {
  const answer = (type?: string) => () => new Response(JSON.stringify({ error: { code: type ? 422 : 502, message: "the provider's answer was too large", ...(type ? { type } : {}) } }), { status: type ? 422 : 502, headers: { "content-type": "application/json", "retry-after-ms": "1" } });
  const calls = async (reply: () => Response) => {
    let made = 0;
    const model = createModel({ modelId: "m", apiKey: "k", baseURL: "https://cp.test/api/llm/v1", fetch: async () => { made++; return reply(); } });
    const err = await generateText({ model, prompt: "hello" }).then(() => expect.unreachable("the call was refused"), (e: unknown) => e);
    return { made, message: failureMessage(err), stopped: stoppedByRun(err) };
  };
  expect(await calls(answer(ANSWER_UNUSABLE))).toEqual({ made: 1, message: "the provider's answer was too large", stopped: false });
  expect(await calls(answer())).toEqual({ made: 3, message: "the provider's answer was too large (after 3 attempts)", stopped: false });
});

test("only a provider that cannot be reached or is briefly overloaded counts as unreachable, never a refusal or a stop", () => {
  const url = "https://openrouter.ai/api/v1/chat/completions";
  const offline = new APICallError({ message: "Cannot connect to API: getaddrinfo ENOTFOUND openrouter.ai", url, requestBodyValues: {}, isRetryable: true });
  const overloaded = new APICallError({ message: "Service Unavailable", url, requestBodyValues: {}, statusCode: 503 });
  const limited = new APICallError({ message: "Too Many Requests", url, requestBodyValues: {}, statusCode: 429 });
  const retried = new RetryError({ message: "failed after 3 attempts", reason: "maxRetriesExceeded", errors: [offline, offline, offline] });
  expect([offline, overloaded, limited, retried].map(providerUnreachable)).toEqual([true, true, true, true]);
  const unauthorised = new APICallError({ message: "No auth credentials found", url, requestBodyValues: {}, statusCode: 401 });
  expect([unauthorised, proxyRefusal("the provider refused the workspace key"), proxyRefusal("the run is no longer active", JOB_STOPPED), new Error("boom")].map(providerUnreachable)).toEqual([false, false, false, false]);
});

const turn = { fixed: "You test a shop.", changing: "\n\nStep 3 of 120.", settled: 2, messages: [{ role: "user" as const, content: "Begin." }, { role: "assistant" as const, content: "Looking." }, { role: "user" as const, content: "Go on." }] };

test.each(["anthropic/claude-sonnet-5.6", "claude-sonnet-5-6"])("an Anthropic model, %s, gets the instructions and the settled history marked for the cache on a message with text to carry it, and what changes every step at the very end", async (modelId) => {
  calls.length = 0;
  const model = createModel({ modelId, apiKey: "k", fetch: fakeOpenRouter });
  await generateText({ model, ...cachedTurn(model, turn) });
  const sent = calls[0]!.body.messages as Array<{ role: string; content: unknown; cache_control?: unknown }>;
  expect(sent.map((m) => [m.role, JSON.stringify(m).includes("cache_control")])).toEqual([["system", true], ["user", true], ["assistant", false], ["user", false], ["user", false]]);
  expect(JSON.stringify(sent.at(-1))).toContain("Step 3 of 120.");
  expect(JSON.stringify(sent[0])).not.toContain("Step 3 of 120.");
});

test("of several results in one step only the last is marked, since a request may hold four marks at most", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "anthropic/claude-sonnet-5.6", apiKey: "k", fetch: fakeOpenRouter });
  const ids = ["a", "b", "c", "d", "e"];
  await generateText({ model, ...cachedTurn(model, { ...turn, settled: 3, messages: [
    { role: "user", content: "Begin." },
    { role: "assistant", content: ids.map((toolCallId) => ({ type: "tool-call", toolCallId, toolName: "note", input: {} })) },
    { role: "tool", content: ids.map((toolCallId) => ({ type: "tool-result", toolCallId, toolName: "note", output: { type: "text", value: "noted" } })) },
  ] }) });
  const sent = calls[0]!.body.messages as Array<{ tool_call_id?: string }>;
  expect(sent.filter((m) => JSON.stringify(m).includes("cache_control")).map((m) => m.tool_call_id)).toEqual([undefined, "e"]);
});

test("any other model gets the instructions as one unmarked text and the history as it is", async () => {
  calls.length = 0;
  const model = createModel({ modelId: "deepseek/deepseek-v4.1-flash", apiKey: "k", fetch: fakeOpenRouter });
  await generateText({ model, ...cachedTurn(model, turn) });
  expect(JSON.stringify(calls[0]!.body)).not.toContain("cache_control");
  expect((calls[0]!.body.messages as unknown[])[0]).toEqual({ role: "system", content: [{ type: "text", text: "You test a shop.\n\nStep 3 of 120." }] });
  expect(calls[0]!.body.messages).toHaveLength(4);
});

async function withServer<T>(answer: (attempt: number, res: import("node:http").ServerResponse) => void, use: (url: string) => Promise<T>): Promise<T> {
  let attempt = 0;
  const server = createServer((_, res) => answer(++attempt, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const COMPLETION = { id: "gen-1", model: "m", choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4, cost: 0.00002 } };

test("a model call whose answer stalls after its headers is given up and asked again", async () => {
  const answered: number[] = [];
  const result = await withServer((attempt, res) => {
    answered.push(attempt);
    res.writeHead(200, { "content-type": "application/json" });
    if (attempt === 1) res.write("\n");
    else res.end(JSON.stringify(COMPLETION));
  }, (baseURL) => generateText({ model: createModel({ modelId: "m", apiKey: "k", baseURL, fetch: fetchWithin(300) }), prompt: "hi" }));
  expect(result.text).toBe("hi");
  expect(answered).toEqual([1, 2]);
}, 15_000);

test("a model that never answers in time fails as an unreachable provider, with the wait in the message", async () => {
  const err = await withServer(() => {}, (baseURL) => generateText({ model: createModel({ modelId: "m", apiKey: "k", baseURL, fetch: fetchWithin(1000) }), prompt: "hi", maxRetries: 0 }).catch((e: unknown) => e));
  expect(providerUnreachable(err)).toBe(true);
  expect(failureMessage(err)).toBe("Cannot connect to API: no full answer within 1 s");
}, 15_000);

test("a caller's own abort is passed on, not reported as a timeout", async () => {
  const stop = new AbortController();
  const call = withServer(() => stop.abort(new Error("stopped")), (url) => fetchWithin(5000)(url, { signal: stop.signal }));
  await expect(call).rejects.toThrow("stopped");
});

test("status, headers and an empty body survive the timed fetch", async () => {
  const [refused, empty] = await withServer((attempt, res) => {
    if (attempt === 1) res.writeHead(429, { "retry-after": "2" }).end("slow down");
    else res.writeHead(204).end();
  }, async (url) => [await fetchWithin(5000)(url), await fetchWithin(5000)(url)] as const);
  expect([refused.status, refused.headers.get("retry-after"), await refused.text()]).toEqual([429, "2", "slow down"]);
  expect(empty.status).toBe(204);
});

test("when the model declines, the stand-in answers and keeps the rest of the conversation, and both are paid for", async () => {
  const own = scriptedModel([text("fine"), declines], 0.01, "first");
  const other = scriptedModel([text("from the stand-in"), text("again")], 0.002, "second");
  const model = withStandIn(own, other);
  const usage = { model: "first", inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0 };
  const budget = new Budget(1);
  const say = async () => (await generateText({ model, prompt: "hi", onStepEnd: (step) => void tallyStep(usage, budget, step) })).text;
  expect(await say()).toBe("fine");
  expect(usage.model).toBe("first");
  expect([await say(), await say()]).toEqual(["from the stand-in", "again"]);
  expect(usage).toMatchObject({ model: "second", steps: 3, inputTokens: 400 });
  expect(usage.costUsd).toBeCloseTo(0.01 + 0.012 + 0.002, 10);
  expect(own.doGenerateCalls).toHaveLength(2);
  expect(JSON.stringify(other.doGenerateCalls[0]!.prompt)).toContain("hi");
});

test("a stand-in the account cannot use leaves the first model's refusal, and any other failure is passed on", async () => {
  const failure = (statusCode: number) => new APICallError({ message: "no", url: "https://a.test", requestBodyValues: {}, statusCode, isRetryable: false });
  const gone = await generateText({ model: withStandIn(scriptedModel([declines]), scriptedModel([failure(404)])), prompt: "hi" });
  expect(gone.finishReason).toBe("content-filter");
  await expect(generateText({ model: withStandIn(scriptedModel([declines]), scriptedModel([failure(402)])), prompt: "hi" })).rejects.toThrow("no");
});

test("a stand-in that fails for a moment is asked again without asking and paying the first model twice", async () => {
  const busy = new APICallError({ message: "busy", url: "https://a.test", requestBodyValues: {}, statusCode: 503, isRetryable: true, responseHeaders: { "retry-after-ms": "1" } });
  const own = scriptedModel([declines], 0.01, "first");
  const usage = { model: "first", inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0 };
  await generateText({ model: withStandIn(own, scriptedModel([busy, text("here")], 0.002, "second")), prompt: "hi", onStepEnd: (step) => void tallyStep(usage, new Budget(1), step) });
  expect(own.doGenerateCalls).toHaveLength(1);
  expect(usage.costUsd).toBeCloseTo(0.012, 10);
});

test("a part of a budget ends at its share, and what it spends counts towards the whole", () => {
  const whole = new Budget(10);
  whole.add(2);
  const part = whole.part(0.5);
  part.add(4);
  expect([part.exceeded, whole.spent, whole.exceeded]).toEqual([true, 6, false]);
  const next = whole.part(0.5);
  whole.add(4);
  expect(next.exceeded).toBe(true);
});
