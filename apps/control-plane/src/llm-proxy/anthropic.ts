import type { Price } from "../llm/prices.ts";

type Json = Record<string, unknown>;
type Block = Json & { type: string };
type Turn = { role: "user" | "assistant"; content: Block[] };

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
const cachedLike = (from: Json) => (isObject(from.cache_control) ? { cache_control: from.cache_control } : {});

function pictureBlock(url: string): Block {
  const data = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return { type: "image", source: data ? { type: "base64", media_type: data[1], data: data[2] } : { type: "url", url } };
}

function blocksOf(content: unknown): Block[] {
  if (typeof content === "string") return content.trim() ? [{ type: "text", text: content }] : [];
  return objects(content).flatMap((part): Block[] => {
    if (part.type === "text") return typeof part.text === "string" && part.text.trim() ? [{ type: "text", text: part.text, ...cachedLike(part) }] : [];
    if (part.type === "image_url" && isObject(part.image_url) && typeof part.image_url.url === "string") return [{ ...pictureBlock(part.image_url.url), ...cachedLike(part) }];
    return [];
  });
}

function argumentsOf(call: Json): Json {
  try {
    const input: unknown = JSON.parse(String((call.function as Json).arguments || "{}"));
    return isObject(input) ? input : {};
  } catch {
    return {};
  }
}

function turnOf(message: Json): Turn {
  if (message.role === "tool") return { role: "user", content: [{ type: "tool_result", tool_use_id: message.tool_call_id, content: blocksOf(message.content), ...cachedLike(message) }] };
  if (message.role !== "assistant") return { role: "user", content: blocksOf(message.content) };
  const calls = objects(message.tool_calls).filter((call) => isObject(call.function));
  return { role: "assistant", content: [...blocksOf(message.content), ...calls.map((call) => ({ type: "tool_use", id: call.id, name: (call.function as Json).name, input: argumentsOf(call) }))] };
}

function toolChoice(choice: unknown, parallel: unknown): Json {
  const alone = parallel === false ? { disable_parallel_tool_use: true } : {};
  if (choice === "none") return { tool_choice: { type: "none" } };
  if (choice === "required") return { tool_choice: { type: "any", ...alone } };
  if (isObject(choice) && isObject(choice.function)) return { tool_choice: { type: "tool", name: choice.function.name, ...alone } };
  return parallel === false ? { tool_choice: { type: "auto", ...alone } } : {};
}

export function toMessagesRequest(chat: Json): Json {
  const all = objects(chat.messages);
  const instructing = (m: Json) => m.role === "system" || m.role === "developer";
  const system = all.filter(instructing).flatMap((m) => blocksOf(m.content));
  const messages: Turn[] = [];
  for (const turn of all.filter((m) => !instructing(m)).map(turnOf)) {
    const last = messages.at(-1);
    if (last?.role === turn.role) last.content.push(...turn.content);
    else if (turn.content.length > 0) messages.push(turn);
  }
  const tools = objects(chat.tools).map((t) => t.function).filter(isObject);
  const schema = isObject(chat.response_format) && isObject(chat.response_format.json_schema) ? chat.response_format.json_schema.schema : undefined;
  return {
    model: chat.model,
    max_tokens: chat.max_tokens,
    ...(system.length > 0 ? { system } : {}),
    messages,
    ...(tools.length > 0 ? { tools: tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), input_schema: t.parameters ?? { type: "object" } })), ...toolChoice(chat.tool_choice, chat.parallel_tool_calls) } : {}),
    ...(schema ? { output_config: { format: { type: "json_schema", schema } } } : {}),
    ...(chat.temperature === undefined ? {} : { temperature: chat.temperature }),
    ...(chat.top_p === undefined ? {} : { top_p: chat.top_p }),
    ...(chat.stop === undefined ? {} : { stop_sequences: [chat.stop].flat() }),
  };
}

const FINISH: Record<string, string> = { tool_use: "tool_calls", max_tokens: "length", model_context_window_exceeded: "length", refusal: "content_filter" };

// platform.claude.com/docs/en/build-with-claude/prompt-caching#pricing
const CACHE_WRITE = 1.25;
const cacheRead = (model: string) => (/^claude-(opus|sonnet)-5-[56]\b/.test(model) ? 0.05 : /^claude-(fable|mythos)-5-[12]\b/.test(model) ? 0.025 : 0.1);

export function toChatAnswer(answer: Json, asked: string, price: Price | null): Json {
  const model = typeof answer.model === "string" ? answer.model : asked;
  const refused = answer.stop_reason === "refusal";
  const blocks = refused ? [] : objects(answer.content);
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
  const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
  const usage = isObject(answer.usage) ? answer.usage : {};
  const [fresh, written, read, output] = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens, usage.output_tokens].map(count) as [number, number, number, number];
  const input = fresh + written + read;
  return {
    id: answer.id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, finish_reason: FINISH[String(answer.stop_reason)] ?? "stop", message: { role: "assistant", content: text || null, ...(calls.length > 0 ? { tool_calls: calls } : {}) } }],
    usage: {
      prompt_tokens: input,
      completion_tokens: output,
      total_tokens: input + output,
      prompt_tokens_details: { cached_tokens: read, cache_write_tokens: written },
      cost: price ? ((fresh + written * CACHE_WRITE + read * cacheRead(model)) * price.promptUsdPerMtok + output * price.completionUsdPerMtok) / 1_000_000 : 0,
    },
  };
}
