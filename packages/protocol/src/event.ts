import { z } from "zod";
import { FindingSchema, GoalOutcomeSchema, MAX_NOTE, MAX_URL, StopReasonSchema, VerdictSchema } from "./finding.ts";

export const JobUsageSchema = z.object({
  model: z.string().max(200),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().max(10_000),
  steps: z.number().int().nonnegative(),
});
export type JobUsage = z.infer<typeof JobUsageSchema>;

export const JobStopReasonSchema = z.union([StopReasonSchema, z.enum(["report", "no_report", "done"])]);
export type JobStopReason = z.infer<typeof JobStopReasonSchema>;

export const BrowserCauseSchema = z.string().max(100).regex(/^net::ERR_[A-Z0-9_]+$/);

const base = { seq: z.number().int().positive().max(2_147_483_647), at: z.iso.datetime(), jobId: z.string().min(1) };

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("job_started"), kind: z.enum(["account_check", "role_session", "group", "replay", "judge", "setup", "triage"]) }),
  z.object({ ...base, type: z.literal("step"), step: z.number().int().positive(), tool: z.string().max(100).nullable(), costUsd: z.number().nonnegative().max(1000), url: z.string().max(MAX_URL).optional() }),
  z.object({ ...base, type: z.literal("note"), text: z.string().max(MAX_NOTE) }),
  z.object({ ...base, type: z.literal("message"), text: z.string().min(1).max(1000) }),
  z.object({ ...base, type: z.literal("standby") }),
  z.object({ ...base, type: z.literal("finding"), finding: FindingSchema }),
  z.object({ ...base, type: z.literal("goal_status"), outcome: GoalOutcomeSchema }),
  z.object({ ...base, type: z.literal("blocked_request"), url: z.string().max(MAX_URL), cause: BrowserCauseSchema.optional() }),
  z.object({ ...base, type: z.literal("bot_protection"), vendor: z.string().min(1).max(100), url: z.string().max(MAX_URL), kind: z.literal("captcha").optional() }),
  z.object({ ...base, type: z.literal("verdict"), findingId: z.string().min(1), verdict: VerdictSchema, observed: z.string().max(8000) }),
  z.object({ ...base, type: z.literal("job_finished"), usage: JobUsageSchema, stoppedBy: JobStopReasonSchema, error: z.string().max(2000).optional() }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventInput = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "seq" | "at"> : never) : never;
