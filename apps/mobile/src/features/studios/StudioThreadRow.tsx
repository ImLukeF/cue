import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveStudioThreadStatusKind } from "@t3tools/client-runtime/studio-threads";
import type { ReactNode } from "react";
import { View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { StudioStatusGlyph, StudioStatusPill } from "./StudioStatusPill";

export function StudioThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  /** Set when the thread runs in a linked coding project instead of the Studio. */
  readonly projectTitle: string | null;
  readonly onPress: () => void;
  readonly trailing?: ReactNode;
  readonly className?: string;
}) {
  const { thread } = props;
  const kind = resolveStudioThreadStatusKind(thread, thread.lastVisitedAt);
  return (
    <View className={cn("flex-row items-center", props.className)}>
      <RowPressable
        accessibilityRole="button"
        onPress={props.onPress}
        className="min-h-12 min-w-0 flex-1 flex-row items-center gap-2.5 px-4 py-2 active:bg-subtle"
      >
        {kind !== null ? (
          <StudioStatusGlyph kind={kind} />
        ) : (
          <View className="size-4 items-center justify-center">
            <SymbolView
              name={thread.settledAt !== null ? "checkmark.circle" : "bubble.left"}
              size={13}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </View>
        )}
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <AppText numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
            {thread.title}
          </AppText>
          {props.projectTitle !== null ? (
            <View className="max-w-[45%] shrink-0 rounded-md bg-subtle px-1.5 py-0.5">
              <AppText numberOfLines={1} className="text-2xs text-foreground-muted">
                {props.projectTitle}
              </AppText>
            </View>
          ) : null}
        </View>
        {kind !== null ? (
          <StudioStatusPill kind={kind} compact />
        ) : (
          <AppText className="text-xs text-foreground-muted">
            <RelativeTime timestamp={thread.updatedAt} />
          </AppText>
        )}
      </RowPressable>
      {props.trailing}
    </View>
  );
}
