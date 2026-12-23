export class UsageLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageLimitError";
  }
}

export function usageLimitError(status, payload) {
  if (status !== 402 || payload?.code !== "usage_limit") return null;
  const explanation = typeof payload.error === "string" ? payload.error.trim() : "";
  return new UsageLimitError(explanation || "You’ve reached your plan’s usage limit.");
}

/**
 * True when a refused chat message means the chat itself is used up: the trial
 * ended, or this month's messages are gone. Other limits (watches, research
 * reports) refuse only that request.
 */
export function isChatLimit(status, payload) {
  if (status !== 402 || payload?.code !== "usage_limit") return false;
  return !!payload.trialEnded || !payload.feature || payload.feature === "advisor_messages";
}
