import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, part, plural } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { childThreadApprovalsAtom } from "../../state/threads.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { studioThreadsAtom } from "./studioState.ts";

const MAX_CHIPS = 4;

/**
 * The Studio threads waiting on an answer, above the main chat's composer. ChildThreadApprovals
 * already shows some approvals there in full, so those are left out.
 */
export function StudioNeedsYouBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly studioRef: ScopedProjectRef;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onViewAll: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { children } = useAtomValue(studioThreadsAtom(props.studioRef));
  const approvals = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const shownApprovals = new Set<string>(approvals.map((entry) => entry.thread.threadId));
  const waiting = children
    .filter(
      (thread) =>
        thread.hasPendingUserInput ||
        (thread.hasPendingApprovals && !shownApprovals.has(thread.id)),
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  if (waiting.length === 0) return null;
  return (
    <View
      layout={{ gap: 8, padding: 12, borderWidth: 1 }}
      style={{ background: theme.card, borderColor: theme.warningBorder, cornerRadius: 18 }}
    >
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          layout={{ width: 6, height: 6 }}
          style={{ background: theme.warning, cornerRadius: 3 }}
        />
        <Text fontSize={13} fontWeight="semibold" color={theme.warning} layout={{ flex: 1 }}>
          {m(
            msg`${plural({ count: waiting.length }, { one: part`${{ count: waiting.length }} Studio thread needs you`, other: part`${{ count: waiting.length }} Studio threads need you` })}`,
          )}
        </Text>
        <Pressable onPress={props.onViewAll}>
          <Text fontSize={13} color={theme.secondary}>
            {m(msg("View all"))}
          </Text>
        </Pressable>
      </View>
      <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {waiting.slice(0, MAX_CHIPS).map((thread) => (
          <Pressable
            key={thread.id}
            onPress={() => props.onOpenThread(thread)}
            layout={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              maxWidth: "100%",
              height: 32,
              paddingLeft: 10,
              paddingRight: 10,
            }}
            style={{ background: theme.subtle, cornerRadius: 10 }}
          >
            <Text fontSize={12} fontWeight="medium" color={theme.warning}>
              {thread.hasPendingApprovals
                ? m(msg({ context: "noun, an agent asks for permission" })`Approval`)
                : m(msg({ context: "noun, an agent asks something" })`Question`)}
            </Text>
            <Text
              fontSize={13}
              color={theme.foreground}
              numberOfLines={1}
              ellipsizeMode="tail"
              layout={{ flexShrink: 1 }}
            >
              {thread.title}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
