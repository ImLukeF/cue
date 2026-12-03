import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { clampPercent, makeUsageLimits } from "@t3tools/provider-core/server/usageLimits";

const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;

const AntigravityUsageBucketSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  window: Schema.optional(Schema.String),
  remaining_fraction: Schema.Number,
  reset_time: Schema.optional(Schema.String),
});

const AntigravityUsageGroupSchema = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  buckets: Schema.optional(Schema.Array(AntigravityUsageBucketSchema)),
});

const AntigravityUsageOutputSchema = Schema.Struct({
  status: Schema.optional(Schema.String),
  command: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      data: Schema.optional(
        Schema.Struct({
          groups: Schema.optional(Schema.Array(AntigravityUsageGroupSchema)),
        }),
      ),
    }),
  ),
});

const decodeAntigravityUsageOutput = Schema.decodeUnknownOption(
  Schema.fromJsonString(AntigravityUsageOutputSchema),
);

function normalizeResetTime(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const parsedMs = Date.parse(raw);
  // agy emits 1970-01-01T00:00:00Z for untouched buckets with no active window reset yet.
  if (!Number.isFinite(parsedMs) || parsedMs <= 0) return undefined;
  const dt = DateTime.make(parsedMs);
  return Option.isSome(dt) ? DateTime.formatIso(dt.value) : undefined;
}

function shortGroupLabel(groupName: string): string {
  const trimmed = groupName.trim();
  if (/^gemini\s+models$/iu.test(trimmed)) return "Gemini";
  if (/^claude\s+and\s+gpt\s+models$/iu.test(trimmed)) return "Claude & GPT";
  return trimmed;
}

function classifyBucketWindow(
  window: string | undefined,
  bucketId: string,
): {
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly windowPrefix: string;
  readonly windowDurationMins?: number;
} {
  const normalized = (window ?? "").trim().toLowerCase();
  const idLower = bucketId.trim().toLowerCase();
  if (normalized === "5h" || idLower.endsWith("-5h")) {
    return { kind: "session", windowPrefix: "5h", windowDurationMins: SESSION_MINS };
  }
  if (normalized === "weekly" || idLower.endsWith("-weekly")) {
    return { kind: "weekly", windowPrefix: "Weekly", windowDurationMins: WEEK_MINS };
  }
  if (normalized === "monthly" || idLower.endsWith("-monthly")) {
    return { kind: "monthly", windowPrefix: "Monthly" };
  }
  return { kind: "other", windowPrefix: window?.trim() || "Quota" };
}

/**
 * Parses `agy usage --json` stdout into Cue's provider-agnostic usage limits contract.
 * Returns `undefined` when stdout is not a successful `usage` JSON payload or has no quota buckets.
 */
export function antigravityUsageLimitsFromOutput(
  stdout: string,
  checkedAt: string,
): ServerProviderUsageLimits | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  const decoded = decodeAntigravityUsageOutput(trimmed);
  if (Option.isNone(decoded)) return undefined;

  const payload = decoded.value;
  if (payload.status !== undefined && payload.status.toUpperCase() !== "SUCCESS") {
    return undefined;
  }
  if (payload.command?.name !== "usage") return undefined;

  const groups = payload.command.data?.groups ?? [];
  const windows: ServerProviderUsageWindow[] = [];

  for (const group of groups) {
    const groupLabel = shortGroupLabel(group.name);
    for (const bucket of group.buckets ?? []) {
      const id = bucket.id.trim();
      if (!id || !Number.isFinite(bucket.remaining_fraction)) continue;
      const usedPercent = clampPercent(Math.round((1 - bucket.remaining_fraction) * 1000) / 10);
      const { kind, windowPrefix, windowDurationMins } = classifyBucketWindow(bucket.window, id);
      const resetsAt = normalizeResetTime(bucket.reset_time);
      windows.push({
        id,
        kind,
        label: groupLabel ? `${windowPrefix} · ${groupLabel}` : windowPrefix,
        usedPercent,
        ...(windowDurationMins !== undefined ? { windowDurationMins } : {}),
        ...(resetsAt !== undefined ? { resetsAt } : {}),
      });
    }
  }

  if (windows.length === 0) return undefined;
  return makeUsageLimits({ checkedAt, windows });
}
