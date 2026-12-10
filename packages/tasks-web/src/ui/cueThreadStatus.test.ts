import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSubagentStatusHints,
  CUE_USER_DISPLAY_NAME_STORAGE_KEY,
  describeThreadPlainly,
  extractActiveProjectionSubagents,
  extractLatestSnippet,
  extractWorkingActivityDetail,
  formatSidebarGreeting,
  groupLiveThreads,
  inferUserFirstName,
  isReadyToShipThread,
  isSubagentThread,
  readSavedUserDisplayName,
  resolveSidebarGreetingPeriod,
  sanitizeUserDisplayName,
  subscribeUserDisplayName,
  summarizeLiveThreadsStatus,
  writeSavedUserDisplayName,
} from "./cueThreadStatus.ts";

const ENV = EnvironmentId.make("env-1");
const PROJECT = ProjectId.make("proj-1");
const PROVIDER = ProviderInstanceId.make("antigravity");
const NOW = DateTime.makeUnsafe("2026-11-28T08:45:00.000Z");

function makeShell(id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) {
  const threadId = ThreadId.make(id);
  const raw: OrchestrationV2ThreadShell = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: PROJECT,
    title: id,
    providerInstanceId: PROVIDER,
    modelSelection: { instanceId: PROVIDER, model: "gemini-3.1-pro", options: [] },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: threadId,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    activityRunStatus: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
  return presentThreadShell(ENV, raw);
}

function makeNativeSubagentShell(
  id: string,
  parentId: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
) {
  return makeShell(id, {
    createdBy: "agent",
    creationSource: "provider",
    lineage: {
      rootThreadId: ThreadId.make(parentId),
      parentThreadId: ThreadId.make(parentId),
      relationshipToParent: "subagent",
    },
    latestRunId: null,
    activeRunId: null,
    activityRunStatus: null,
    status: "idle",
    ...overrides,
  });
}

describe("describeThreadPlainly", () => {
  it("reports running provider-native subagents as Working using parent subagent hints", () => {
    const child = makeNativeSubagentShell("sub-running", "parent-1");
    expect(child.runtime).toBeNull();
    expect(child.latestRun).toBeNull();

    const state = describeThreadPlainly(child, {
      subagentHint: { status: "running", startedAt: "2026-11-28T08:44:00.000Z" },
    });
    expect(state).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
      startedAt: "2026-11-28T08:44:00.000Z",
    });

    expect(describeThreadPlainly(child, { subagentHint: { status: "pending" } })).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
    });
  });

  it("reports running provider-native subagents via parent pendingBackgroundTasks when detail is unloaded", () => {
    const child = makeNativeSubagentShell("sub-bg", "parent-1");
    const parent = makeShell("parent-1", {
      latestRunId: RunId.make("run-1"),
      status: "completed",
      pendingBackgroundTasks: [
        {
          taskId: "call-1",
          kind: "subagent",
          childThreadId: child.id,
          description: "Voice Failure Debugger",
        },
      ],
    });

    expect(describeThreadPlainly(child, { parentShell: parent })).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
    });
  });

  it("reports finished provider-native subagents as Done (never Idle), including Antigravity idle status", () => {
    const child = makeNativeSubagentShell("sub-done", "parent-1");

    expect(describeThreadPlainly(child, { subagentHint: { status: "idle" } })).toMatchObject({
      label: "Done",
      tone: "done",
      active: false,
    });

    expect(describeThreadPlainly(child, { subagentHint: { status: "completed" } })).toMatchObject({
      label: "Done",
      tone: "done",
      active: false,
    });

    // Unloaded finished parent with no pending background tasks still shows Done, never Idle.
    expect(describeThreadPlainly(child)).toMatchObject({
      label: "Done",
      tone: "done",
      active: false,
    });
  });

  it("reports failed and stopped provider-native subagents accurately", () => {
    const child = makeNativeSubagentShell("sub-err", "parent-1");

    expect(describeThreadPlainly(child, { subagentHint: { status: "failed" } })).toMatchObject({
      label: "Error",
      tone: "error",
      active: false,
    });

    expect(describeThreadPlainly(child, { subagentHint: { status: "cancelled" } })).toMatchObject({
      label: "Stopped",
      tone: "idle",
      active: false,
    });
  });

  it("handles app-owned delegated subagents with real runs", () => {
    const running = makeShell("delegated-run", {
      createdBy: "agent",
      creationSource: "mcp",
      lineage: {
        rootThreadId: ThreadId.make("parent-1"),
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
      },
      latestRunId: RunId.make("run-1"),
      activeRunId: RunId.make("run-1"),
      activityRunStatus: "running",
      status: "running",
    });
    expect(describeThreadPlainly(running)).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
    });

    const completed = makeShell("delegated-done", {
      createdBy: "agent",
      creationSource: "mcp",
      lineage: {
        rootThreadId: ThreadId.make("parent-1"),
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
      },
      latestRunId: RunId.make("run-2"),
      status: "completed",
    });
    expect(describeThreadPlainly(completed)).toMatchObject({
      label: "Done",
      tone: "done",
      active: false,
    });

    const failed = makeShell("delegated-fail", {
      createdBy: "agent",
      creationSource: "mcp",
      lineage: {
        rootThreadId: ThreadId.make("parent-1"),
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
      },
      latestRunId: RunId.make("run-3"),
      status: "failed",
      lastError: "boom",
    });
    expect(describeThreadPlainly(failed)).toMatchObject({
      label: "Error",
      tone: "error",
      active: false,
    });
  });

  it("prefers live progress over prompt for active subagents", () => {
    const child = makeNativeSubagentShell("sub-progress", "parent-1", {
      title: "Subagent: Voice Debugger",
    });

    const state = describeThreadPlainly(child, {
      subagentHint: {
        status: "running",
        progress: "Running `vp test run` on voiceBriefing.test.ts",
        prompt: "Investigate neural TTS fallback regressions",
      },
    });

    expect(state).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
      activityDetail: "Running vp test run on voiceBriefing.test.ts",
    });
  });

  it("uses cleaned 1-line prompt for active Antigravity/ACP subagents without progress", () => {
    const child = makeNativeSubagentShell("sub-prompt", "parent-1", {
      title: "Subagent: Sidebar Subtitle Worker",
    });

    const state = describeThreadPlainly(child, {
      subagentHint: {
        status: "running",
        progress: null,
        prompt:
          "- Update [cueThreadStatus.ts](file:///repo/cueThreadStatus.ts)\n- Add `activityDetail` subtitle support",
      },
    });

    expect(state).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
      activityDetail: "Update cueThreadStatus.ts Add activityDetail subtitle support",
    });
  });

  it("falls back to parent pendingBackgroundTasks description when hint has no progress or prompt", () => {
    const child = makeNativeSubagentShell("sub-pending-desc", "parent-1", {
      title: "Subagent: Codebase Researcher",
    });
    const parent = makeShell("parent-1", {
      latestRunId: RunId.make("run-1"),
      status: "completed",
      pendingBackgroundTasks: [
        {
          taskId: "call-42",
          kind: "subagent",
          childThreadId: child.id,
          description: "Inspecting provider projection wiring in `entities.ts`",
        },
      ],
    });

    const state = describeThreadPlainly(child, { parentShell: parent });
    expect(state).toMatchObject({
      label: "Working",
      tone: "working",
      active: true,
      activityDetail: "Inspecting provider projection wiring in entities.ts",
    });
  });

  it("uses result or lastError as activityDetail for failed subagents", () => {
    const nativeFailed = makeNativeSubagentShell("sub-fail-result", "parent-1", {
      title: "Subagent: Test Runner",
    });
    expect(
      describeThreadPlainly(nativeFailed, {
        subagentHint: {
          status: "failed",
          result: "AssertionError: expected 2 to be 3",
          progress: "Running unit tests",
          prompt: "Run unit tests",
        },
      }),
    ).toMatchObject({
      label: "Error",
      tone: "error",
      active: false,
      activityDetail: "AssertionError: expected 2 to be 3",
    });

    const delegatedFailed = makeShell("delegated-fail-err", {
      createdBy: "agent",
      creationSource: "mcp",
      title: "Subagent: Migration Runner",
      lineage: {
        rootThreadId: ThreadId.make("parent-1"),
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
      },
      latestRunId: RunId.make("run-9"),
      status: "failed",
      lastError: "SQLITE_BUSY: database is locked",
    });
    expect(describeThreadPlainly(delegatedFailed)).toMatchObject({
      label: "Error",
      tone: "error",
      active: false,
      activityDetail: "SQLITE_BUSY: database is locked",
    });
  });

  it("drops activityDetail when it duplicates shell.title or its formatted display title", () => {
    const child = makeNativeSubagentShell("sub-dedup", "parent-1", {
      title: "Subagent: Voice Failure Debugger",
    });

    expect(
      describeThreadPlainly(child, {
        subagentHint: {
          status: "running",
          prompt: "  voice failure debugger  ",
        },
      }).activityDetail,
    ).toBeNull();

    expect(
      describeThreadPlainly(child, {
        subagentHint: {
          status: "running",
          prompt: "Subagent: Voice Failure Debugger",
        },
      }).activityDetail,
    ).toBeNull();
  });

  it("classifies top-level threads and does not treat user forks as subagents", () => {
    const fork = makeShell("fork-1", {
      lineage: {
        rootThreadId: ThreadId.make("parent-1"),
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "fork",
      },
    });
    expect(isSubagentThread(fork)).toBe(false);
    expect(describeThreadPlainly(fork)).toMatchObject({
      label: "Idle",
      tone: "idle",
      active: false,
    });

    const waitingOnBg = makeShell("parent-bg", {
      latestRunId: RunId.make("run-1"),
      status: "completed",
      pendingBackgroundTasks: [{ taskId: "bg-1", kind: "subagent", description: "Worker" }],
    });
    expect(describeThreadPlainly(waitingOnBg)).toMatchObject({
      label: "Waiting",
      tone: "waiting",
      active: true,
    });
  });
});

describe("buildSubagentStatusHints & summarizeLiveThreadsStatus", () => {
  it("extracts hints from parent projections and counts running native subagents in spoken status", () => {
    const parentId = ThreadId.make("parent-1");
    const runningChild = makeNativeSubagentShell("sub-1", "parent-1");
    const finishedChild = makeNativeSubagentShell("sub-2", "parent-1");
    const parent = makeShell("parent-1", {
      latestRunId: RunId.make("run-1"),
      activeRunId: RunId.make("run-1"),
      activityRunStatus: "running",
      status: "running",
    });

    const parentStructure = {
      environmentId: ENV,
      projection: {
        thread: {
          id: parentId,
          creationSource: "web",
          lineage: parent.lineage,
        },
        nodes: [],
        subagents: [
          {
            id: NodeId.make("n-1"),
            childThreadId: runningChild.id,
            status: "running",
            progress: "Checking sidebar status rendering",
            prompt: "Add live subagent activity subtitles",
            result: null,
            startedAt: NOW,
            updatedAt: NOW,
          },
          {
            id: NodeId.make("n-2"),
            childThreadId: finishedChild.id,
            status: "idle",
            progress: null,
            prompt: "",
            result: "Completed verification",
            startedAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
    } as unknown as EnvironmentThreadStructure;

    const hints = buildSubagentStatusHints([parentStructure]);
    expect(hints.get(`${ENV}:${runningChild.id}`)).toMatchObject({
      status: "running",
      progress: "Checking sidebar status rendering",
      prompt: "Add live subagent activity subtitles",
      result: null,
    });
    expect(hints.get(`${ENV}:${finishedChild.id}`)).toMatchObject({
      status: "idle",
      progress: null,
      prompt: null,
      result: "Completed verification",
    });

    expect(summarizeLiveThreadsStatus([parent, runningChild, finishedChild], hints)).toEqual({
      workingThreads: 1,
      waitingThreads: 0,
      errorThreads: 0,
      runningSubagents: 1,
    });
  });

  it("groups live threads into Needs you, Working, and Recent buckets", () => {
    const approvalThread = makeShell("t-approval", {
      title: "Approval thread",
      pendingRuntimeRequest: {
        kind: "approval",
        requestId: "req-1",
        createdAt: NOW,
      } as unknown as OrchestrationV2ThreadShell["pendingRuntimeRequest"],
    });
    const inputThread = makeShell("t-input", {
      title: "Input thread",
      pendingRuntimeRequest: {
        kind: "user_input",
        requestId: "req-2",
        createdAt: NOW,
      } as unknown as OrchestrationV2ThreadShell["pendingRuntimeRequest"],
    });
    const errorThread = makeShell("t-error", {
      title: "Failed thread",
      status: "failed",
      latestRunId: RunId.make("run-err"),
    });
    const workingThread = makeShell("t-working", {
      title: "Working thread",
      status: "running",
      activityRunStatus: "running",
      activeRunId: RunId.make("run-work"),
      latestRunId: RunId.make("run-work"),
    });
    const waitingBgThread = makeShell("t-bg", {
      title: "Waiting on subagent",
      pendingBackgroundTasks: [
        {
          id: "bg-1",
          kind: "subagent",
          childThreadId: ThreadId.make("c-1"),
          description: "Running tests",
          startedAt: NOW,
        },
      ] as unknown as OrchestrationV2ThreadShell["pendingBackgroundTasks"],
    });
    const doneThread = makeShell("t-done", {
      title: "Done thread",
      status: "completed",
      latestRunId: RunId.make("run-done"),
    });

    const entries = [
      approvalThread,
      inputThread,
      errorThread,
      workingThread,
      waitingBgThread,
      doneThread,
    ].map((shell) => ({ shell, state: describeThreadPlainly(shell) }));

    const grouped = groupLiveThreads(entries);
    expect(grouped.needsYou.map((item) => item.shell.id)).toEqual([
      approvalThread.id,
      inputThread.id,
      errorThread.id,
    ]);
    expect(grouped.working.map((item) => item.shell.id)).toEqual([
      workingThread.id,
      waitingBgThread.id,
    ]);
    expect(grouped.recent.map((item) => item.shell.id)).toEqual([doneThread.id]);
  });

  it("formats compact greetings, infers user first name, and detects ready-to-ship & plan-ready threads", () => {
    expect(inferUserFirstName(["/Users/luke/Development/cue"])).toBe("Luke");
    expect(inferUserFirstName(["/home/ubuntu/app", "/Users/root/test"])).toBeNull();
    expect(resolveSidebarGreetingPeriod(9, false)).toBe("morning");
    expect(resolveSidebarGreetingPeriod(14, false)).toBe("afternoon");
    expect(resolveSidebarGreetingPeriod(20, false)).toBe("evening");
    expect(resolveSidebarGreetingPeriod(14, true)).toBe("welcome_back");
    expect(formatSidebarGreeting(9, "Luke", false)).toBe("Morning, Luke.");
    expect(formatSidebarGreeting(14, "Luke", false)).toBe("Afternoon, Luke.");
    expect(formatSidebarGreeting(20, "Luke", false)).toBe("Evening, Luke.");
    expect(formatSidebarGreeting(14, "Luke", true)).toBe("Welcome back, Luke.");
    expect(formatSidebarGreeting(9, null, false)).toBe("Good morning.");

    const planThread = makeShell("t-plan", {
      title: "Plan review",
      hasActionableProposedPlan: true,
    });
    const planState = describeThreadPlainly(planThread);
    expect(planState.label).toBe("Plan ready");
    expect(planState.needsUser).toBe(true);

    const branchDone = makeShell("t-branch-done", {
      title: "Feature branch",
      status: "completed",
      branch: "feat/sidebar" as OrchestrationV2ThreadShell["branch"],
      latestVisibleMessage: {
        id: "msg-1" as never,
        role: "assistant",
        text: "**Finished** updating the sidebar layout.",
        updatedAt: NOW,
      },
    });
    const plainDone = makeShell("t-plain-done", {
      title: "Chat only",
      status: "completed",
    });
    expect(
      isReadyToShipThread({ shell: branchDone, state: describeThreadPlainly(branchDone) }),
    ).toBe(true);
    expect(
      isReadyToShipThread(
        { shell: branchDone, state: describeThreadPlainly(branchDone) },
        { hasDeployScript: true, undeployedCommits: 1, deploying: false },
      ),
    ).toBe(true);
    expect(
      isReadyToShipThread(
        { shell: branchDone, state: describeThreadPlainly(branchDone) },
        { hasDeployScript: true, undeployedCommits: 0, deploying: false },
      ),
    ).toBe(false);
    expect(
      isReadyToShipThread(
        { shell: branchDone, state: describeThreadPlainly(branchDone) },
        { hasDeployScript: false, undeployedCommits: 2, deploying: false },
      ),
    ).toBe(false);
    expect(
      isReadyToShipThread(
        { shell: branchDone, state: describeThreadPlainly(branchDone) },
        { hasDeployScript: true, undeployedCommits: 2, deploying: true },
      ),
    ).toBe(false);
    expect(
      isReadyToShipThread({ shell: branchDone, state: describeThreadPlainly(branchDone) }, null),
    ).toBe(false);
    expect(isReadyToShipThread({ shell: plainDone, state: describeThreadPlainly(plainDone) })).toBe(
      false,
    );
    expect(extractLatestSnippet(branchDone)).toBe("Finished updating the sidebar layout.");
  });
});

function withMockBrowserWindow(
  run: (ctx: { readonly storage: Map<string, string>; readonly target: EventTarget }) => void,
): void {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };

  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  try {
    run({ storage, target });
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "window", previous);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}

describe("user display name persistence", () => {
  it("sanitizes display names by trimming, collapsing whitespace, and capping length at 32 chars", () => {
    expect(sanitizeUserDisplayName("")).toBeNull();
    expect(sanitizeUserDisplayName("   \t\n  ")).toBeNull();
    expect(sanitizeUserDisplayName("  Alex  ")).toBe("Alex");
    expect(sanitizeUserDisplayName("  Mary\t\n  Jane   Watson ")).toBe("Mary Jane Watson");
    expect(sanitizeUserDisplayName("a".repeat(40))).toBe("a".repeat(32));
    expect(sanitizeUserDisplayName(`${"a".repeat(31)} bcdef`)).toBe("a".repeat(31));
  });

  it("reads, writes, clears, and notifies subscribers for saved display names", () => {
    expect(readSavedUserDisplayName()).toBeNull();

    withMockBrowserWindow(({ storage, target }) => {
      let notifications = 0;
      const unsubscribe = subscribeUserDisplayName(() => {
        notifications += 1;
      });

      expect(readSavedUserDisplayName()).toBeNull();

      writeSavedUserDisplayName("  Alex   Rivera ");
      expect(storage.get(CUE_USER_DISPLAY_NAME_STORAGE_KEY)).toBe("Alex Rivera");
      expect(readSavedUserDisplayName()).toBe("Alex Rivera");
      expect(notifications).toBe(1);

      // Clearing to blank persists "" so callers can opt out of an OS-inferred fallback.
      writeSavedUserDisplayName("   ");
      expect(storage.get(CUE_USER_DISPLAY_NAME_STORAGE_KEY)).toBe("");
      expect(readSavedUserDisplayName()).toBe("");
      expect(notifications).toBe(2);

      writeSavedUserDisplayName("");
      expect(storage.get(CUE_USER_DISPLAY_NAME_STORAGE_KEY)).toBe("");
      expect(readSavedUserDisplayName()).toBe("");
      expect(notifications).toBe(3);

      writeSavedUserDisplayName("Sam");
      expect(readSavedUserDisplayName()).toBe("Sam");
      expect(notifications).toBe(4);

      // Passing null removes the key and restores the unset (fallback) state.
      writeSavedUserDisplayName(null);
      expect(storage.has(CUE_USER_DISPLAY_NAME_STORAGE_KEY)).toBe(false);
      expect(readSavedUserDisplayName()).toBeNull();
      expect(notifications).toBe(5);

      const relevantStorageEvent = Object.assign(new Event("storage"), {
        key: CUE_USER_DISPLAY_NAME_STORAGE_KEY,
      });
      target.dispatchEvent(relevantStorageEvent);
      expect(notifications).toBe(6);

      const unrelatedStorageEvent = Object.assign(new Event("storage"), {
        key: "other:key",
      });
      target.dispatchEvent(unrelatedStorageEvent);
      expect(notifications).toBe(6);

      unsubscribe();
      writeSavedUserDisplayName("Taylor");
      expect(readSavedUserDisplayName()).toBe("Taylor");
      expect(notifications).toBe(6);
    });
  });
});

describe("extractWorkingActivityDetail & extractActiveProjectionSubagents", () => {
  it("extracts live step detail for top-level working threads from turn items and fallbacks", () => {
    const runId = RunId.make("run-live");
    const workingShell = makeShell("thread-working", {
      latestRunId: runId,
      activeRunId: runId,
      activityRunStatus: "running",
      status: "running",
      goal: {
        objective: "Verify sidebar rendering",
        status: "active",
      },
    });

    const withCommand = {
      environmentId: ENV,
      projection: {
        thread: { id: ThreadId.make("thread-working") },
        subagents: [],
        turnItems: [
          {
            type: "command_execution",
            runId,
            input: "vp test run apps/web/src/components/Sidebar.logic.test.ts\n",
          },
        ],
      },
    } as unknown as EnvironmentThreadStructure;

    expect(describeThreadPlainly(workingShell, { projection: withCommand }).activityDetail).toBe(
      "$ vp test run apps/web/src/components/Sidebar.logic.test.ts",
    );

    const withFileEdit = {
      environmentId: ENV,
      projection: {
        thread: { id: ThreadId.make("thread-working") },
        subagents: [],
        turnItems: [
          {
            type: "file_change",
            runId,
            fileName: "apps/web/src/components/sidebar/SidebarThreadRow.tsx",
          },
        ],
      },
    } as unknown as EnvironmentThreadStructure;

    expect(extractWorkingActivityDetail(workingShell, withFileEdit)).toBe(
      "Editing SidebarThreadRow.tsx",
    );

    const withDynamicTool = {
      environmentId: ENV,
      projection: {
        thread: { id: ThreadId.make("thread-working") },
        subagents: [],
        turnItems: [
          {
            type: "dynamic_tool",
            runId,
            toolName: "mcp_t3-code_preview_snapshot",
            input: { toolSummary: "Inspect rendered sidebar layout" },
          },
        ],
      },
    } as unknown as EnvironmentThreadStructure;

    expect(extractWorkingActivityDetail(workingShell, withDynamicTool)).toBe(
      "Inspect rendered sidebar layout",
    );

    // Without a loaded projection, falls back to the shell's active goal objective.
    expect(extractWorkingActivityDetail(workingShell, null)).toBe("Verify sidebar rendering");
  });

  it("extracts active projection subagents directly even without a child shell", () => {
    const now = DateTime.makeUnsafe("2026-12-03T00:05:00.000Z");
    const remoteEnv = EnvironmentId.make("env-remote");
    const parentStructure = {
      environmentId: ENV,
      projection: {
        thread: { id: ThreadId.make("parent-live") },
        subagents: [
          {
            id: NodeId.make("sub-node-1"),
            childThreadId: null,
            driver: ProviderDriverKind.make("claudeAgent"),
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            title: "Subagent: Codebase Researcher",
            prompt: "Audit SidebarThreadRow layout",
            progress: "Reading SidebarThreadRow.tsx",
            status: "running",
            startedAt: now,
            updatedAt: now,
            result: null,
          },
          {
            id: NodeId.make("sub-node-remote"),
            childThreadId: null,
            remoteChild: {
              environmentId: remoteEnv,
              threadId: ThreadId.make("remote-child-1"),
              label: "ai-vps",
            },
            driver: ProviderDriverKind.make("antigravity"),
            providerInstanceId: ProviderInstanceId.make("codex"),
            title: "Subagent: VPS Deploy Worker",
            prompt: "Deploy branch",
            progress: null,
            status: "running",
            startedAt: now,
            updatedAt: now,
            result: null,
          },
          {
            id: NodeId.make("sub-node-2"),
            childThreadId: ThreadId.make("child-done"),
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: ProviderInstanceId.make("codex"),
            title: "Subagent: Linter",
            prompt: "Run lint",
            progress: null,
            status: "completed",
            startedAt: now,
            updatedAt: now,
            result: "Clean",
          },
        ],
        turnItems: [],
      },
    } as unknown as EnvironmentThreadStructure;

    expect(extractActiveProjectionSubagents(parentStructure)).toEqual([
      {
        key: `${ENV}:sub:sub-node-1`,
        id: null,
        environmentId: ENV,
        providerEnvironmentId: ENV,
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        title: "Codebase Researcher",
        detail: "Reading SidebarThreadRow.tsx",
        tone: "working",
      },
      {
        key: `${ENV}:sub:sub-node-remote`,
        id: null,
        environmentId: ENV,
        providerEnvironmentId: remoteEnv,
        providerInstanceId: ProviderInstanceId.make("codex"),
        driver: null,
        title: "VPS Deploy Worker",
        detail: "Deploy branch",
        tone: "working",
      },
    ]);
  });
});
