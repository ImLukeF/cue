import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";

import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "./environment/scoped.ts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./state/models.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  type ThreadListStatusInput,
} from "./state/threadStatus.ts";

export interface StudioProjectLike {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
  readonly studioMainThreadId?: ThreadId | null | undefined;
}

export interface StudioThreadLike {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly lineage?:
    | {
        readonly rootThreadId?: ThreadId | null | undefined;
        readonly parentThreadId?: ThreadId | null | undefined;
      }
    | null
    | undefined;
}

export type StudioThreadStatusKind =
  | "approval"
  | "input"
  | "action"
  | "request"
  | "preparing"
  | "working"
  | "waiting"
  | "limited"
  | "failed"
  | "done";

export type StudioThreadBucket = "needs-you" | "active" | "idle" | "resolved";

export type StudioThreadStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "runtime"
  | "settledAt"
  | "latestRun"
  | "lastVisitedAt"
> &
  Partial<
    Pick<
      ThreadListStatusInput,
      | "pendingSubagentRequest"
      | "pendingGuestMessageCount"
      | "blockedOnThreadWait"
      | "connectionPhase"
      | "remoteWorking"
      | "pendingBackgroundTasks"
    >
  > & {
    readonly source?:
      | Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest" | "latestRunQuiet">
      | undefined;
  };

export interface StudioSummaryKinds {
  readonly topKind: StudioThreadStatusKind | null;
  readonly needsYouCount: number;
  readonly activeCount: number;
  readonly failedCount: number;
  readonly completedCount: number;
}

export const STUDIO_STATUS_PRIORITY: Readonly<Record<StudioThreadStatusKind, number>> = {
  approval: 0,
  input: 1,
  action: 2,
  request: 3,
  preparing: 4,
  working: 5,
  waiting: 6,
  limited: 7,
  failed: 8,
  done: 9,
};

export function isStudioNeedsYouKind(kind: StudioThreadStatusKind): boolean {
  return kind === "approval" || kind === "input" || kind === "action" || kind === "request";
}

export function isStudioActiveKind(kind: StudioThreadStatusKind): boolean {
  return kind === "preparing" || kind === "working" || kind === "waiting";
}

export function isStudioFailedKind(kind: StudioThreadStatusKind): boolean {
  return kind === "failed" || kind === "limited";
}

export function isNonStudioProject(
  project: { readonly studioMainThreadId?: ThreadId | null | undefined } | null | undefined,
): boolean {
  return !isStudioProject(project);
}

export function collectStudioProjectKeys(
  projects: ReadonlyArray<StudioProjectLike>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const project of projects) {
    if (!isStudioProject(project)) continue;
    keys.add(scopedProjectKey(scopeProjectRef(project.environmentId, project.id)));
  }
  return keys;
}

/**
 * Matches every child thread belonging to a Studio: threads created directly
 * inside the Studio project plus cross-project tasks delegated from the Studio
 * main chat into a linked coding project.
 */
export function isStudioChildThread(
  thread: StudioThreadLike,
  studio: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly mainThreadId: ThreadId | null;
  },
): boolean {
  if (thread.environmentId !== studio.environmentId) return false;
  if (studio.mainThreadId !== null && thread.id === studio.mainThreadId) return false;
  if (thread.projectId === studio.projectId) return true;
  if (studio.mainThreadId === null) return false;
  return (
    thread.lineage?.rootThreadId === studio.mainThreadId ||
    thread.lineage?.parentThreadId === studio.mainThreadId
  );
}

/** The Studio a thread belongs to, as its main chat or as one of the threads it runs. */
export function findOwningStudio<T extends StudioProjectLike>(
  projects: ReadonlyArray<T>,
  thread: StudioThreadLike,
): T | null {
  const studios = projects.filter(
    (project) => isStudioProject(project) && project.environmentId === thread.environmentId,
  );
  return (
    studios.find((studio) => studio.id === thread.projectId) ??
    studios.find((studio) =>
      isStudioChildThread(thread, {
        environmentId: studio.environmentId,
        projectId: studio.id,
        mainThreadId: studio.studioMainThreadId ?? null,
      }),
    ) ??
    null
  );
}

/**
 * Collects every scoped thread key owned by any Studio (main chats, direct
 * Studio threads, cross-project delegated Studio threads, and nested subagents)
 * so coding thread lists and activity monitors leave them out.
 */
export function collectStudioThreadKeys(
  projects: ReadonlyArray<StudioProjectLike>,
  threads: ReadonlyArray<StudioThreadLike>,
): ReadonlySet<string> {
  const studioProjectKeys = new Set<string>();
  const owned = new Set<string>();

  for (const project of projects) {
    if (!isStudioProject(project)) continue;
    studioProjectKeys.add(scopedProjectKey(scopeProjectRef(project.environmentId, project.id)));
    const mainThreadId = project.studioMainThreadId;
    if (mainThreadId != null) {
      owned.add(scopedThreadKey(scopeThreadRef(project.environmentId, mainThreadId)));
    }
  }

  if (studioProjectKeys.size === 0) return owned;

  for (const thread of threads) {
    if (
      studioProjectKeys.has(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      )
    ) {
      owned.add(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
    }
  }

  // Propagate through root/parent lineage so cross-project delegated threads and
  // subagents spawned by any Studio thread stay owned by their Studio.
  let added = true;
  while (added) {
    added = false;
    for (const thread of threads) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (owned.has(key)) continue;
      const rootThreadId = thread.lineage?.rootThreadId ?? null;
      const parentThreadId = thread.lineage?.parentThreadId ?? null;
      const rootOwned =
        rootThreadId !== null &&
        owned.has(scopedThreadKey(scopeThreadRef(thread.environmentId, rootThreadId)));
      const parentOwned =
        parentThreadId !== null &&
        owned.has(scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId)));
      if (rootOwned || parentOwned) {
        owned.add(key);
        added = true;
      }
    }
  }

  return owned;
}

export function filterNonStudioThreads<T extends StudioThreadLike>(
  projects: ReadonlyArray<StudioProjectLike>,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const studioThreadKeys = collectStudioThreadKeys(projects, threads);
  if (studioThreadKeys.size === 0) return threads;
  return threads.filter(
    (thread) =>
      !studioThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
  );
}

function toThreadStatusInput(
  thread: Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput" | "runtime"> &
    Partial<
      Pick<
        ThreadListStatusInput,
        | "pendingSubagentRequest"
        | "pendingGuestMessageCount"
        | "blockedOnThreadWait"
        | "connectionPhase"
        | "remoteWorking"
        | "pendingBackgroundTasks"
        | "source"
      >
    >,
): ThreadListStatusInput {
  return {
    hasPendingApprovals: thread.hasPendingApprovals,
    hasPendingUserInput: thread.hasPendingUserInput,
    pendingSubagentRequest: thread.pendingSubagentRequest ?? null,
    pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
    runtime: thread.runtime,
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
    connectionPhase: thread.connectionPhase ?? "connected",
    remoteWorking: thread.remoteWorking ?? false,
    ...(thread.pendingBackgroundTasks !== undefined
      ? { pendingBackgroundTasks: thread.pendingBackgroundTasks }
      : {}),
    ...(thread.source !== undefined ? { source: thread.source } : {}),
  };
}

export function resolveStudioThreadStatusKind(
  thread: StudioThreadStatusInput,
  lastVisitedAt: string | null | undefined,
): StudioThreadStatusKind | null {
  const status = resolveThreadListRowStatus({
    ...toThreadStatusInput(thread),
    latestRun: thread.latestRun,
    lastVisitedAt,
  });
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "preparing":
    case "working":
    case "waiting":
    case "failed":
    case "limited":
      return status;
    case "ready":
      return hasUnseenCompletion({
        latestRun: thread.latestRun,
        lastVisitedAt,
        ...(thread.source !== undefined ? { source: thread.source } : {}),
      })
        ? "done"
        : null;
    case "connecting":
    case "reconnecting":
    case "offline":
      return null;
  }
}

export function resolveStudioSummaryKinds<T extends StudioThreadStatusInput>(
  threads: ReadonlyArray<T>,
  resolveLastVisitedAt: (thread: T) => string | null | undefined,
): StudioSummaryKinds {
  let topKind: StudioThreadStatusKind | null = null;
  let needsYouCount = 0;
  let activeCount = 0;
  let failedCount = 0;
  let completedCount = 0;

  for (const thread of threads) {
    const kind = resolveStudioThreadStatusKind(thread, resolveLastVisitedAt(thread));
    if (kind === null) continue;
    if (isStudioNeedsYouKind(kind)) needsYouCount += 1;
    else if (isStudioActiveKind(kind)) activeCount += 1;
    else if (isStudioFailedKind(kind)) failedCount += 1;
    else if (kind === "done") completedCount += 1;

    if (topKind === null || STUDIO_STATUS_PRIORITY[kind] < STUDIO_STATUS_PRIORITY[topKind]) {
      topKind = kind;
    }
  }

  return {
    topKind,
    needsYouCount,
    activeCount,
    failedCount,
    completedCount,
  };
}

export function studioThreadBucket(
  thread: Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "runtime" | "settledAt"
  > &
    Partial<
      Pick<
        ThreadListStatusInput,
        | "pendingSubagentRequest"
        | "pendingGuestMessageCount"
        | "blockedOnThreadWait"
        | "connectionPhase"
        | "remoteWorking"
        | "pendingBackgroundTasks"
        | "source"
      >
    >,
): StudioThreadBucket {
  const status = resolveThreadListStatus(toThreadStatusInput(thread));
  if (status === "approval" || status === "input" || status === "action" || status === "request") {
    return "needs-you";
  }
  if (
    status === "preparing" ||
    status === "working" ||
    status === "waiting" ||
    threadRuntimeIsActive(thread.runtime)
  ) {
    return "active";
  }
  if (thread.settledAt !== null) return "resolved";
  return "idle";
}

function studioThreadSortRank<
  T extends Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "runtime" | "settledAt"
  > &
    Partial<StudioThreadStatusInput>,
>(thread: T, resolveLastVisitedAt?: (thread: T) => string | null | undefined): number {
  const bucket = studioThreadBucket(thread);
  if (bucket === "needs-you") return 0;
  if (bucket === "active") return 1;
  if (resolveLastVisitedAt !== undefined && thread.latestRun !== undefined) {
    const kind = resolveStudioThreadStatusKind(
      {
        ...thread,
        latestRun: thread.latestRun,
        lastVisitedAt: thread.lastVisitedAt ?? null,
      },
      resolveLastVisitedAt(thread),
    );
    if (kind !== null && (isStudioFailedKind(kind) || kind === "done")) {
      return 2;
    }
  }
  if (bucket === "idle") return 3;
  return 4;
}

export function sortStudioThreads<
  T extends Pick<
    EnvironmentThreadShell,
    "id" | "updatedAt" | "hasPendingApprovals" | "hasPendingUserInput" | "runtime" | "settledAt"
  > &
    Partial<StudioThreadStatusInput>,
>(
  threads: ReadonlyArray<T>,
  resolveLastVisitedAt?: (thread: T) => string | null | undefined,
): ReadonlyArray<T> {
  // Spread makes a fresh array; Hermes lacks `toSorted`.
  return [...threads].sort((left, right) => {
    const rankDiff =
      studioThreadSortRank(left, resolveLastVisitedAt) -
      studioThreadSortRank(right, resolveLastVisitedAt);
    if (rankDiff !== 0) return rankDiff;
    const updatedDiff = right.updatedAt.localeCompare(left.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    return left.id.localeCompare(right.id);
  });
}

export function selectVisibleStudioThreads<
  T extends Pick<
    EnvironmentThreadShell,
    "id" | "environmentId" | "hasPendingApprovals" | "hasPendingUserInput" | "runtime" | "settledAt"
  > &
    Partial<StudioThreadStatusInput>,
>(
  sortedThreads: ReadonlyArray<T>,
  options: {
    readonly expandedAll: boolean;
    readonly activeThreadKey: string | null;
    readonly defaultLimit?: number | undefined;
    readonly resolveLastVisitedAt?: ((thread: T) => string | null | undefined) | undefined;
  },
): { readonly visible: ReadonlyArray<T>; readonly hiddenCount: number } {
  const defaultLimit = options.defaultLimit ?? 6;
  if (options.expandedAll || sortedThreads.length <= defaultLimit) {
    return { visible: sortedThreads, hiddenCount: 0 };
  }
  const alwaysIncluded = new Set<string>();
  for (const thread of sortedThreads) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const rank = studioThreadSortRank(thread, options.resolveLastVisitedAt);
    if (rank <= 2 || key === options.activeThreadKey) {
      alwaysIncluded.add(key);
    }
  }
  let remainingBudget = Math.max(0, defaultLimit - alwaysIncluded.size);
  const visible: Array<T> = [];
  for (const thread of sortedThreads) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (alwaysIncluded.has(key)) {
      visible.push(thread);
      continue;
    }
    if (remainingBudget > 0) {
      visible.push(thread);
      remainingBudget -= 1;
    }
  }
  return { visible, hiddenCount: sortedThreads.length - visible.length };
}
