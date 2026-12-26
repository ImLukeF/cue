import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey, scopeThreadRef } from "./environment/scoped.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import {
  filterNonStudioThreads,
  isNonStudioProject,
  isStudioActiveKind,
  isStudioFailedKind,
  isStudioNeedsYouKind,
  resolveStudioSummaryKinds,
  resolveStudioThreadStatusKind,
  selectVisibleStudioThreads,
  sortStudioThreads,
  STUDIO_STATUS_PRIORITY,
  studioThreadBucket,
  type StudioThreadStatusInput,
} from "./studioThreads.ts";

const ENV = EnvironmentId.make("env-local");
const STUDIO_ID = ProjectId.make("proj-studio");
const CODING_ID = ProjectId.make("proj-coding");
const MAIN_ID = ThreadId.make("thread-studio-main");
const PROVIDER_ID = ProviderInstanceId.make("provider-default");

function makeRuntime(
  status: NonNullable<EnvironmentThreadShell["runtime"]>["status"] = "completed",
  extra: Partial<NonNullable<EnvironmentThreadShell["runtime"]>> = {},
): NonNullable<EnvironmentThreadShell["runtime"]> {
  return {
    status,
    activeRunId: null,
    providerInstanceId: PROVIDER_ID,
    providerName: null,
    lastError: null,
    updatedAt: "2026-12-18T00:00:00.000Z",
    ...extra,
  };
}

type TestStudioThread = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "projectId" | "updatedAt" | "lineage"
> &
  StudioThreadStatusInput;

function makeThread(
  id: string,
  overrides: Partial<Omit<TestStudioThread, "id" | "environmentId">> = {},
): TestStudioThread {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    environmentId: ENV,
    projectId: overrides.projectId ?? STUDIO_ID,
    updatedAt: overrides.updatedAt ?? "2026-12-18T00:00:00.000Z",
    hasPendingApprovals: overrides.hasPendingApprovals ?? false,
    hasPendingUserInput: overrides.hasPendingUserInput ?? false,
    runtime: overrides.runtime === undefined ? makeRuntime("completed") : overrides.runtime,
    settledAt: overrides.settledAt ?? null,
    latestRun: overrides.latestRun ?? null,
    lastVisitedAt: overrides.lastVisitedAt ?? null,
    lineage: overrides.lineage ?? {
      rootThreadId: threadId,
      parentThreadId: null,
      relationshipToParent: null,
    },
    ...(overrides.pendingSubagentRequest !== undefined
      ? { pendingSubagentRequest: overrides.pendingSubagentRequest }
      : {}),
    ...(overrides.pendingGuestMessageCount !== undefined
      ? { pendingGuestMessageCount: overrides.pendingGuestMessageCount }
      : {}),
    ...(overrides.blockedOnThreadWait !== undefined
      ? { blockedOnThreadWait: overrides.blockedOnThreadWait }
      : {}),
    ...(overrides.connectionPhase !== undefined
      ? { connectionPhase: overrides.connectionPhase }
      : {}),
    ...(overrides.remoteWorking !== undefined ? { remoteWorking: overrides.remoteWorking } : {}),
    ...(overrides.pendingBackgroundTasks !== undefined
      ? { pendingBackgroundTasks: overrides.pendingBackgroundTasks }
      : {}),
    ...(overrides.source !== undefined ? { source: overrides.source } : {}),
  };
}

describe("client-runtime studioThreads", () => {
  it("identifies non-Studio projects and filters out Studio-owned threads", () => {
    const studioProject = { environmentId: ENV, id: STUDIO_ID, studioMainThreadId: MAIN_ID };
    const codingProject = { environmentId: ENV, id: CODING_ID, studioMainThreadId: null };

    expect(isNonStudioProject(studioProject)).toBe(false);
    expect(isNonStudioProject(codingProject)).toBe(true);
    expect(isNonStudioProject(null)).toBe(true);

    const main = makeThread(MAIN_ID, { projectId: STUDIO_ID });
    const directChild = makeThread("t-direct", { projectId: STUDIO_ID });
    const delegated = makeThread("t-delegated", {
      projectId: CODING_ID,
      lineage: {
        rootThreadId: MAIN_ID,
        parentThreadId: MAIN_ID,
        relationshipToParent: "subagent",
      },
    });
    const regular = makeThread("t-regular", { projectId: CODING_ID });

    expect(
      filterNonStudioThreads(
        [studioProject, codingProject],
        [main, directChild, delegated, regular],
      ).map((thread) => thread.id),
    ).toEqual(["t-regular"]);
    expect(filterNonStudioThreads([codingProject], [regular])).toEqual([regular]);
  });

  it("resolves status kinds, buckets, predicates, and summary priority", () => {
    const approval = makeThread("t-approval", { hasPendingApprovals: true });
    const input = makeThread("t-input", { hasPendingUserInput: true });
    const request = makeThread("t-request", { pendingGuestMessageCount: 1 });
    const preparing = makeThread("t-preparing", { runtime: makeRuntime("preparing") });
    const working = makeThread("t-working", { runtime: makeRuntime("running") });
    const waiting = makeThread("t-waiting", { runtime: makeRuntime("idle") });
    const limited = makeThread("t-limited", {
      runtime: makeRuntime("failed", { lastErrorClass: "usage_limit" }),
    });
    const failed = makeThread("t-failed", {
      runtime: makeRuntime("failed"),
      lastVisitedAt: "2026-12-18T01:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-fail"),
        status: "failed",
        requestedAt: "2026-12-18T01:10:00.000Z",
        startedAt: "2026-12-18T01:10:00.000Z",
        completedAt: "2026-12-18T01:20:00.000Z",
        assistantMessageId: null,
      },
    });
    const done = makeThread("t-done", {
      lastVisitedAt: "2026-12-18T01:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-done"),
        status: "completed",
        requestedAt: "2026-12-18T01:10:00.000Z",
        startedAt: "2026-12-18T01:10:00.000Z",
        completedAt: "2026-12-18T01:20:00.000Z",
        assistantMessageId: null,
      },
    });
    const quietDone = makeThread("t-quiet", {
      lastVisitedAt: "2026-12-18T01:00:00.000Z",
      latestRun: done.latestRun,
      source: { pendingRuntimeRequest: null, latestRunQuiet: true },
    });
    const offline = makeThread("t-offline", { connectionPhase: "offline" });
    const resolved = makeThread("t-resolved", { settledAt: "2026-12-18T02:00:00.000Z" });

    expect(resolveStudioThreadStatusKind(approval, null)).toBe("approval");
    expect(resolveStudioThreadStatusKind(input, null)).toBe("input");
    expect(resolveStudioThreadStatusKind(request, null)).toBe("request");
    expect(resolveStudioThreadStatusKind(preparing, null)).toBe("preparing");
    expect(resolveStudioThreadStatusKind(working, null)).toBe("working");
    expect(resolveStudioThreadStatusKind(waiting, null)).toBe("waiting");
    expect(resolveStudioThreadStatusKind(limited, null)).toBe("limited");
    expect(resolveStudioThreadStatusKind(failed, failed.lastVisitedAt)).toBe("failed");
    expect(resolveStudioThreadStatusKind(failed, "2026-12-18T01:25:00.000Z")).toBeNull();
    expect(resolveStudioThreadStatusKind(done, done.lastVisitedAt)).toBe("done");
    expect(resolveStudioThreadStatusKind(done, "2026-12-18T01:25:00.000Z")).toBeNull();
    expect(resolveStudioThreadStatusKind(quietDone, quietDone.lastVisitedAt)).toBeNull();
    expect(resolveStudioThreadStatusKind(offline, null)).toBeNull();

    expect(studioThreadBucket(approval)).toBe("needs-you");
    expect(studioThreadBucket(working)).toBe("active");
    expect(studioThreadBucket(done)).toBe("idle");
    expect(studioThreadBucket(resolved)).toBe("resolved");

    expect(isStudioNeedsYouKind("approval")).toBe(true);
    expect(isStudioActiveKind("working")).toBe(true);
    expect(isStudioFailedKind("limited")).toBe(true);
    expect(STUDIO_STATUS_PRIORITY.approval).toBeLessThan(STUDIO_STATUS_PRIORITY.working);

    const summary = resolveStudioSummaryKinds(
      [done, failed, limited, waiting, working, preparing, request, input, approval],
      (thread) => thread.lastVisitedAt,
    );
    expect(summary).toEqual({
      topKind: "approval",
      needsYouCount: 3,
      activeCount: 3,
      failedCount: 2,
      completedCount: 1,
    });
  });

  it("sorts Studio threads without mutating input and caps overflow while keeping key rows", () => {
    const resolveVisitedAt = (thread: TestStudioThread) => thread.lastVisitedAt;
    const raw = [
      makeThread("t-resolved-hidden", {
        settledAt: "2026-12-18T02:00:00.000Z",
        updatedAt: "2026-12-18T02:00:00.000Z",
      }),
      makeThread("t-idle", { updatedAt: "2026-12-18T05:00:00.000Z" }),
      makeThread("t-resolved-open", {
        settledAt: "2026-12-18T03:00:00.000Z",
        updatedAt: "2026-12-18T03:00:00.000Z",
      }),
      makeThread("t-done", {
        updatedAt: "2026-12-18T01:30:00.000Z",
        lastVisitedAt: "2026-12-18T01:00:00.000Z",
        latestRun: {
          runId: RunId.make("run-1"),
          status: "completed",
          requestedAt: "2026-12-18T01:10:00.000Z",
          startedAt: "2026-12-18T01:10:00.000Z",
          completedAt: "2026-12-18T01:30:00.000Z",
          assistantMessageId: null,
        },
      }),
      makeThread("t-active", {
        runtime: makeRuntime("running"),
        updatedAt: "2026-12-18T02:00:00.000Z",
      }),
      makeThread("t-needs", {
        hasPendingApprovals: true,
        updatedAt: "2026-12-18T01:00:00.000Z",
      }),
    ];
    const originalOrder = raw.map((thread) => thread.id);

    const sorted = sortStudioThreads(raw, resolveVisitedAt);
    expect(raw.map((thread) => thread.id)).toEqual(originalOrder);
    expect(sorted.map((thread) => thread.id)).toEqual([
      "t-needs",
      "t-active",
      "t-done",
      "t-idle",
      "t-resolved-open",
      "t-resolved-hidden",
    ]);

    const selected = selectVisibleStudioThreads(sorted, {
      expandedAll: false,
      activeThreadKey: scopedThreadKey(scopeThreadRef(ENV, ThreadId.make("t-resolved-open"))),
      defaultLimit: 4,
      resolveLastVisitedAt: resolveVisitedAt,
    });
    expect(selected.visible.map((thread) => thread.id)).toEqual([
      "t-needs",
      "t-active",
      "t-done",
      "t-resolved-open",
    ]);
    expect(selected.hiddenCount).toBe(2);
  });
});
