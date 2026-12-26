import { expect, test } from "vitest";
import { toChatAnswer, toMessagesRequest } from "./anthropic.ts";

const MARK = { cache_control: { type: "ephemeral" } };
const call = (id: string, args: unknown) => ({ id, type: "function", function: { name: "look", arguments: typeof args === "string" ? args : JSON.stringify(args) } });
const price = { promptUsdPerMtok: 2, completionUsdPerMtok: 10 };

test("instructions, tool calls, their results, pictures and cache marks keep their place", () => {
  const request = toMessagesRequest({
    model: "claude-sonnet-5-6", max_tokens: 900, tool_choice: "auto",
    messages: [
      { role: "system", content: [{ type: "text", text: "rules", ...MARK }] },
      { role: "user", content: "begin" },
      { role: "assistant", content: null, tool_calls: [call("a", { x: 1 }), call("b", "{broken")], reasoning: "hm" },
      { role: "tool", tool_call_id: "a", name: "look", content: "page" },
      { role: "tool", tool_call_id: "b", name: "look", content: [{ type: "text", text: "shot" }, { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }], ...MARK },
      { role: "user", content: "step 2 of 9" },
    ],
    tools: [{ type: "function", function: { name: "look", description: "looks", parameters: { type: "object", properties: {} } } }],
  });
  expect(request).toEqual({
    model: "claude-sonnet-5-6", max_tokens: 900,
    system: [{ type: "text", text: "rules", ...MARK }],
    messages: [
      { role: "user", content: [{ type: "text", text: "begin" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "look", input: { x: 1 } }, { type: "tool_use", id: "b", name: "look", input: {} }] },
      { role: "user", content: [
        { type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "page" }] },
        { type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: "shot" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } }], ...MARK },
        { type: "text", text: "step 2 of 9" },
      ] },
    ],
    tools: [{ name: "look", description: "looks", input_schema: { type: "object", properties: {} } }],
  });
});

test("an empty or blank text or an empty turn, which the API refuses, is left out", () => {
  const { messages } = toMessagesRequest({ messages: [{ role: "user", content: "go" }, { role: "assistant", content: null }, { role: "assistant", content: "\n\n" }, { role: "user", content: [{ type: "text", text: "" }, { type: "text", text: " " }, { type: "text", text: "on" }] }] }) as { messages: unknown };
  expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "go" }, { type: "text", text: "on" }] }]);
});

test("a forced tool, one call at a time, a schema and stop words are asked for in the API's own words", () => {
  const tools = [{ type: "function", function: { name: "look" } }];
  expect(toMessagesRequest({ messages: [], tools, tool_choice: "required", parallel_tool_calls: false })).toMatchObject({ tool_choice: { type: "any", disable_parallel_tool_use: true } });
  expect(toMessagesRequest({ messages: [], tools, tool_choice: { type: "function", function: { name: "look" } } })).toMatchObject({ tool_choice: { type: "tool", name: "look" } });
  expect(toMessagesRequest({ messages: [], tools, parallel_tool_calls: false })).toMatchObject({ tool_choice: { type: "auto", disable_parallel_tool_use: true } });
  expect(toMessagesRequest({ messages: [], stop: "END", response_format: { type: "json_schema", json_schema: { name: "plan", schema: { type: "object" } } } })).toMatchObject({ stop_sequences: ["END"], output_config: { format: { type: "json_schema", schema: { type: "object" } } } });
});

test("an answer comes back as a chat completion, with every kind of input token counted at its own price", () => {
  const answer = toChatAnswer({
    id: "msg_1", model: "claude-sonnet-5-6", stop_reason: "tool_use",
    content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Looking." }, { type: "tool_use", id: "a", name: "look", input: { x: 1 } }],
    usage: { input_tokens: 100, cache_creation_input_tokens: 2_000, cache_read_input_tokens: 40_000, output_tokens: 50 },
  }, "claude-sonnet-5-6", price) as { choices: unknown; usage: { cost: number } };
  expect(answer.choices).toEqual([{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: "Looking.", tool_calls: [{ id: "a", type: "function", function: { name: "look", arguments: '{"x":1}' } }] } }]);
  expect(answer.usage).toMatchObject({ prompt_tokens: 42_100, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 40_000, cache_write_tokens: 2_000 } });
  expect(answer.usage.cost).toBeCloseTo((100 * 2 + 2_000 * 2.5 + 40_000 * 0.1 + 50 * 10) / 1e6, 12);
});

test.each([["claude-opus-5-5", 0.05], ["claude-fable-5-2", 0.025], ["claude-sonnet-5", 0.1], ["claude-haiku-5-5", 0.1], ["claude-haiku-4-5-20251001", 0.1]])("%s reads its cache at %s of the input price", (model, share) => {
  const { usage } = toChatAnswer({ model, content: [], usage: { cache_read_input_tokens: 1_000_000 } }, model, price) as { usage: { cost: number } };
  expect(usage.cost).toBeCloseTo(2 * share, 10);
});

test("a declined turn is a content filter and never hands over a tool call it broke off", () => {
  expect(toChatAnswer({ stop_reason: "refusal", content: [{ type: "tool_use", id: "a", name: "look", input: {} }] }, "claude-sonnet-5-6", price)).toMatchObject({ model: "claude-sonnet-5-6", choices: [{ finish_reason: "content_filter", message: { role: "assistant", content: null } }] });
});
