import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { isCursorAgentSdkRunnerError } from "./CursorAgentSdk.ts";

// The SDK maps backend details to codes like PRO_USER_USAGE_LIMIT or RATE_LIMITED, without a status.
const USAGE_LIMIT_CODE = /^\w*_usage_limit$/i;
// Short rate limits and capacity shortages. Cursor also sends spent allowances as RATE_LIMITED*.
const RATE_LIMIT_CODE =
  /^(?:resource_exhausted|rate_limited(?:_changeable)?|\w*_rate_limit(?:_exceeded)?)$/i;
// Cursor sends these for a spent weekly allowance and for a model the plan leaves out.
const PRICING_CODE = /^usage_pricing_required(?:_changeable)?$/i;
// Only the wording tells a spent allowance from the other refusals that share its code.
const USAGE_LIMIT_MESSAGE =
  /\b(?:usage limits?|out of usage|increase limits for faster responses|hit your spend limit)\b/i;
// Local agent-loop failures can omit the SDK code and leave only a title and detail.
const RATE_LIMIT_MESSAGE = /\b(?:rate limit(?:s|ed)?|too many requests)\b/i;

/** Whether a Cursor run error or thrown SDK error is spent quota or a passing rate limit. */
export function cursorLimitKind(cause: unknown) {
  const error = isCursorAgentSdkRunnerError(cause) ? cause.cause : cause;
  if (typeof error !== "object" || error === null) return undefined;
  const rawCode = Reflect.get(error, "code");
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  const message = Reflect.get(error, "message");
  if (USAGE_LIMIT_CODE.test(code)) return "usage";
  const rateLimited =
    Reflect.get(error, "name") === "RateLimitError" ||
    Reflect.get(error, "status") === 429 ||
    RATE_LIMIT_CODE.test(code) ||
    (!code && typeof message === "string" && RATE_LIMIT_MESSAGE.test(message));
  if (
    (!code || rateLimited || PRICING_CODE.test(code)) &&
    typeof message === "string" &&
    USAGE_LIMIT_MESSAGE.test(message)
  ) {
    return "usage";
  }
  return rateLimited ? "rate" : undefined;
}

/**
 * When spent quota refills, read once after a usage limit. Cursor's windows share one reset and
 * Cursor already refused this turn, so any spent window counts. Weekly plans can report
 * `apiPercentUsed: 0` beside a spent allowance, which the account-wide check reads as room left.
 */
export const cursorUsageLimitResetAt = Effect.fnUntraced(function* (
  readUsageLimits: Effect.Effect<ServerProviderUsageLimits>,
) {
  const limits = yield* readUsageLimits.pipe(Effect.timeoutOption("5 seconds"));
  const now = yield* Clock.currentTimeMillis;
  return Option.getOrUndefined(limits)?.windows.find(
    (window) =>
      window.usedPercent >= 100 &&
      window.resetsAt !== undefined &&
      Date.parse(window.resetsAt) > now,
  )?.resetsAt;
});
