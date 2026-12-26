import { useAtomValue } from "@effect/atom-react";
import { isStudioChildThread } from "@t3tools/client-runtime/studio-threads";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, T, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { childThreadApprovalsAtom } from "../../state/threads";
import { useStudioThreadShells } from "./studioData";
import { StudioStatusGlyph } from "./StudioStatusPill";

export interface StudioNeedsYouBarProps {
  /** The Studio's main chat. */
  readonly threadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onViewAll: () => void;
}

/** Studio threads waiting on the user, minus approvals the chat already shows inline. */
export function StudioNeedsYouBar({
  threadRef,
  environmentId,
  projectId,
  onOpenThread,
  onViewAll,
}: StudioNeedsYouBarProps) {
  const gt = useGT();
  const threads = useStudioThreadShells();
  const inlineApprovals = useAtomValue(childThreadApprovalsAtom(threadRef));
  if (threadRef === null || projectId === null) return null;

  const inlineThreadIds = new Set(inlineApprovals.map((entry) => entry.thread.threadId));
  const scope = { environmentId, projectId, mainThreadId: threadRef.threadId };
  const waiting = threads
    .filter(
      (thread) =>
        isStudioChildThread(thread, scope) &&
        (thread.hasPendingUserInput ||
          (thread.hasPendingApprovals && !inlineThreadIds.has(thread.id))),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  if (waiting.length === 0) return null;

  return (
    <View className="mx-3.5 mb-2 gap-1 rounded-2xl border border-warning-border bg-card px-3 pb-3 pt-1">
      <View className="flex-row items-center gap-2">
        <StudioStatusGlyph kind="input" />
        <AppText
          numberOfLines={1}
          className="min-w-0 flex-1 text-xs font-t3-semibold text-warning-foreground"
        >
          {gt`${plural(
            { count: waiting.length },
            {
              one: part`${{ count: waiting.length }} Studio thread needs you`,
              other: part`${{ count: waiting.length }} Studio threads need you`,
            },
          )}`}
        </AppText>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onViewAll}
          className="min-h-9 justify-center px-1 active:opacity-70"
        >
          <AppText className="text-xs font-t3-medium text-foreground-muted">
            <T>View all</T>
          </AppText>
        </Pressable>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {waiting.slice(0, 3).map((thread) => (
          <Pressable
            key={thread.id}
            accessibilityRole="button"
            onPress={() => onOpenThread(thread.id)}
            className="min-h-9 max-w-full flex-row items-center gap-1.5 rounded-xl bg-subtle px-3 active:opacity-70"
          >
            <AppText className="text-2xs font-t3-medium text-warning-foreground">
              {thread.hasPendingUserInput ? (
                <T context="why a thread is waiting">Question</T>
              ) : (
                <T context="why a thread is waiting">Approval</T>
              )}
            </AppText>
            <AppText numberOfLines={1} className="shrink text-xs">
              {thread.title}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
