const STAND_INS: Record<string, string> = {
  "anthropic/claude-sonnet-5.6": "anthropic/claude-sonnet-5",
  "anthropic/claude-sonnet-5.5": "anthropic/claude-sonnet-5",
  "claude-sonnet-5-6": "claude-sonnet-5",
  "claude-sonnet-5-5": "claude-sonnet-5",
};

export const standInFor = (modelId: string): string | undefined => STAND_INS[modelId];
