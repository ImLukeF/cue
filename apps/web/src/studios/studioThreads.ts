import {
  collectStudioThreadKeys,
  isStudioChildThread,
  resolveStudioSummaryKinds,
  resolveStudioThreadStatusKind,
  selectVisibleStudioThreads,
  sortStudioThreads,
  studioThreadBucket,
  type StudioProjectLike,
  type StudioThreadBucket,
  type StudioThreadLike,
  type StudioThreadStatusInput,
  type StudioThreadStatusKind,
} from "@t3tools/client-runtime/studio-threads";

import {
  THREAD_STATUS_LABELS,
  type ThreadStatusLabelEntry,
  type ThreadStatusLabelKind,
} from "~/sidebarThreadRow/ThreadStatusLabel";

export type { StudioThreadBucket, StudioThreadStatusInput, StudioThreadStatusKind };

export type StudioStatusEntry = Omit<ThreadStatusLabelEntry, "kind"> & {
  readonly kind: ThreadStatusLabelKind;
};

export interface StudioSummaryStatus {
  readonly topStatus: StudioStatusEntry | null;
  readonly needsYouCount: number;
  readonly activeCount: number;
  readonly failedCount: number;
  readonly completedCount: number;
}

function toStudioStatusEntry(kind: StudioThreadStatusKind): StudioStatusEntry {
  return {
    kind,
    ...THREAD_STATUS_LABELS[kind],
  };
}

export function resolveStudioThreadStatusLabel(
  thread: StudioThreadStatusInput,
  lastVisitedAt: string | null | undefined,
): StudioStatusEntry | null {
  const kind = resolveStudioThreadStatusKind(thread, lastVisitedAt);
  return kind === null ? null : toStudioStatusEntry(kind);
}

export function resolveStudioSummaryStatus<T extends StudioThreadStatusInput>(
  threads: ReadonlyArray<T>,
  resolveLastVisitedAt: (thread: T) => string | null | undefined,
): StudioSummaryStatus {
  const summary = resolveStudioSummaryKinds(threads, resolveLastVisitedAt);
  return {
    topStatus: summary.topKind === null ? null : toStudioStatusEntry(summary.topKind),
    needsYouCount: summary.needsYouCount,
    activeCount: summary.activeCount,
    failedCount: summary.failedCount,
    completedCount: summary.completedCount,
  };
}

export function studioStatusDotClassName(kind: ThreadStatusLabelKind): string {
  switch (kind) {
    case "approval":
    case "input":
    case "action":
    case "limited":
      return "bg-warning";
    case "request":
      return "bg-guest";
    case "preparing":
    case "working":
      return "bg-info";
    case "waiting":
      return "bg-muted-foreground";
    case "failed":
      return "bg-error";
    case "done":
      return "bg-success";
  }
}

/**
 * Collects every scoped thread key owned by Studios (main chats, nested child
 * threads, and subagents) so the sidebar's flat Threads list leaves them out.
 */
export function collectClaimedStudioThreadKeys(
  studios: ReadonlyArray<StudioProjectLike>,
  threads: ReadonlyArray<StudioThreadLike>,
): ReadonlyArray<string> {
  return [...collectStudioThreadKeys(studios, threads)].toSorted();
}

export {
  isStudioChildThread,
  selectVisibleStudioThreads as selectVisibleStudioSidebarThreads,
  sortStudioThreads as sortStudioSidebarThreads,
  studioThreadBucket,
};
