import { z } from "zod";

export const MAX_NOTE = 4000;
export const MAX_GOAL_NOTE = 2000;
export const MAX_URL = 4096;
export const MAX_QUOTE = 300;

export const FindingSchema = z
  .object({
    id: z.string().min(1).max(100),
    kind: z.enum(["defect", "friction"]),
    goal: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(300),
    observed: z.string().trim().min(1).max(4000),
    reproduction: z.array(z.string().trim().min(1).max(1000)).min(1).max(30),
    severity: z.enum(["low", "medium", "high"]),
    url: z.string().max(MAX_URL).optional(),
    quote: z.string().trim().min(1).max(MAX_QUOTE).optional(),
    by: z.array(z.string().min(1).max(100)).max(30).optional(),
  })
  .refine((f) => f.kind !== "defect" || f.reproduction.length >= 2, {
    message: "a defect needs at least two reproduction steps",
    path: ["reproduction"],
  })
  .refine((f) => f.by === undefined || f.by.length === f.reproduction.length, {
    message: "by names one person for each reproduction step",
    path: ["by"],
  });
export type Finding = z.infer<typeof FindingSchema>;

export const GOAL_BLOCKERS = ["product", "setup", "person"] as const;
export type GoalBlocker = (typeof GOAL_BLOCKERS)[number];

export const GoalOutcomeSchema = z.object({
  goal: z.string().min(1).max(100),
  status: z.enum(["reached", "failed", "not_attempted"]),
  note: z.string().max(MAX_GOAL_NOTE),
  blockedBy: z.enum(GOAL_BLOCKERS).optional(),
});
export type GoalOutcome = z.infer<typeof GoalOutcomeSchema>;

export const StopReasonSchema = z.enum(["finish", "max_steps", "budget", "error"]);
export type StopReason = z.infer<typeof StopReasonSchema>;

export const RoleResultSchema = z.object({
  persona: z.string().min(1),
  goals: z.array(GoalOutcomeSchema),
  findings: z.array(FindingSchema),
  stoppedBy: StopReasonSchema,
  error: z.string().optional(),
});
export type RoleResult = z.infer<typeof RoleResultSchema>;

export const VerdictSchema = z.enum(["confirmed", "refuted", "inconclusive"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const ReplayObservationSchema = z.object({
  completed: z.boolean(),
  observed: z.string().max(8000),
  blockedAt: z.number().int().positive().nullable(),
  botProtection: z.object({ vendor: z.string().min(1).max(100), url: z.string().max(MAX_URL), kind: z.literal("captcha").optional() }).optional(),
});
export type ReplayObservation = z.infer<typeof ReplayObservationSchema>;
