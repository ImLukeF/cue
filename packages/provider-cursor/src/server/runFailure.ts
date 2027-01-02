import { makeProviderFailure } from "@t3tools/provider-core/server/failure";

import { cursorSdkFailureMessage, isCursorAgentSdkRunnerError } from "./CursorAgentSdk.ts";
import { cursorLimitKind } from "./limitFailure.ts";
import { isCursorSdkError } from "./sdk.ts";

export interface CursorFailureReason {
  readonly message: string;
  readonly code?: string | undefined;
}

/** The SDK's own error under the runner wrapper. Other thrown values are defects and stay generic. */
export function cursorSdkErrorReason(cause: unknown): CursorFailureReason | undefined {
  const error = isCursorAgentSdkRunnerError(cause) ? cause.cause : cause;
  return isCursorSdkError(error, "CursorSdkError")
    ? { message: error.message, code: error.code }
    : undefined;
}

export function cursorRunFailure(input: {
  readonly reason: CursorFailureReason | undefined;
  readonly model: string;
  readonly class: "provider_error" | "transport_error";
  readonly cause?: unknown;
}) {
  const code = input.reason?.code?.trim() || undefined;
  const raw = input.reason?.message.trim() || undefined;
  // Transport dumps arrive as `Error: ConnectError: [unavailable] <detail>`, and
  // ConnectError messages repeat their code as a `[resource_exhausted] ` prefix.
  const detail =
    raw
      ?.replace(/^Error:\s*/u, "")
      .replace(/^[A-Za-z]+Error:\s*/u, "")
      .replace(/^\[[a-z_]+\]\s*/u, "")
      .trim() || undefined;
  const kind = cursorLimitKind(input.cause ?? input.reason);
  let message: string | undefined;
  if (kind === "usage") {
    const model = input.model === "auto" || input.model === "default" ? "" : ` for ${input.model}`;
    // Cursor names its reset date only in prose; keep that sentence visible.
    const resetSentence = /[^.!]*\breset[^.!]*[.!]/iu.exec(detail ?? "")?.[0]?.trim();
    message = `Grok Build usage limit reached${model}.${
      resetSentence === undefined ? "" : ` ${resetSentence}`
    } Switch to another model or provider to keep working now.`;
  } else if (kind === "rate") {
    message =
      "Grok Build is rate-limiting requests or temporarily out of capacity. Try again shortly.";
  } else {
    const reason = detail?.replace(/[.\s]+$/u, "");
    if (input.class === "transport_error") {
      message = `Grok Build's servers didn't respond${reason === undefined ? "" : ` (${reason})`}. Check your connection and send again.`;
    } else if (reason !== undefined) {
      message = `Grok Build reported an error: ${reason}. Send the message again.`;
    }
  }
  return {
    failure: makeProviderFailure({
      cause: input.cause,
      class: kind === "usage" ? "usage_limit" : input.class,
      driver: CURSOR_DRIVER,
      message,
      code: code ?? null,
      detail: raw,
    }),
    ...(kind === "rate" ? { rateLimited: true } : {}),
  };
}

const CURSOR_DRIVER = "cursor";

/**
 * A run the SDK broke. Our reading of Cursor's own errors, including the usage
 * limit, comes first; a runner error without one is read from its SDK message.
 */
export function cursorTransportFailure(cause: unknown, model: string) {
  const reason =
    cursorSdkErrorReason(cause) ??
    (isCursorAgentSdkRunnerError(cause) ? { message: cursorSdkFailureMessage(cause) } : undefined);
  return cursorRunFailure({
    reason,
    model,
    class: "transport_error",
    cause,
  });
}
