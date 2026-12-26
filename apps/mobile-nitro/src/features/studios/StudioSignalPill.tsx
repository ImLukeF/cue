import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isStudioActiveKind,
  isStudioFailedKind,
  isStudioNeedsYouKind,
  resolveStudioThreadStatusKind,
  type StudioSummaryKinds,
  type StudioThreadStatusKind,
} from "@t3tools/client-runtime/studio-threads";
import { themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import { msg } from "gt-i18n";
import type { ReactNode } from "react";
import { Text, View } from "nitro-ui-renderer";

import { type MessageResolver, useMessages } from "../../i18n/messages.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { threadLastVisitedAt } from "./studioState.ts";

function studioStatusColor(theme: Theme, kind: StudioThreadStatusKind): string {
  switch (kind) {
    case "approval":
    case "input":
    case "action":
    case "limited":
      return theme.warning;
    case "request":
      return theme.request;
    case "preparing":
    case "working":
      return theme.working;
    case "waiting":
      return theme.muted;
    case "failed":
      return theme.closed;
    case "done":
      return theme.done;
  }
}

function studioStatusLabel(kind: StudioThreadStatusKind, m: MessageResolver): string {
  switch (kind) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return m(msg("Needs you"));
    case "preparing":
    case "working":
      return m(msg({ context: "status, an agent is working now" })`Live`);
    case "waiting":
      return m(msg({ context: "status, an agent waits on other work" })`Waiting`);
    case "limited":
      return m(msg({ context: "status, stopped by a usage limit" })`Limited`);
    case "failed":
      return m(msg({ context: "status, the last run failed" })`Failed`);
    case "done":
      return m(msg({ context: "status, finished work to look at" })`Ready`);
  }
}

/** How many of the Studio's threads share its most urgent status. */
function summaryCount(summary: StudioSummaryKinds): number {
  if (summary.topKind === null) return 0;
  if (isStudioNeedsYouKind(summary.topKind)) return summary.needsYouCount;
  if (isStudioActiveKind(summary.topKind)) return summary.activeCount;
  if (isStudioFailedKind(summary.topKind)) return summary.failedCount;
  return summary.completedCount;
}

/** The Studio's status as text, for places that cannot draw the pill. */
export function studioSummaryText(
  summary: StudioSummaryKinds | null,
  m: MessageResolver,
): string | null {
  if (summary === null || summary.topKind === null) return null;
  const count = summaryCount(summary);
  const status = studioStatusLabel(summary.topKind, m);
  return count > 1 ? `${count} ${status}` : status;
}

export function StudioSignalPill(props: {
  readonly kind: StudioThreadStatusKind;
  readonly count?: number;
}) {
  const theme = useTheme();
  const m = useMessages();
  const color = studioStatusColor(theme, props.kind);
  return (
    <View
      layout={{
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 22,
        paddingLeft: 8,
        paddingRight: 8,
      }}
      style={{ background: themeColorWithAlpha(color, 0.14), cornerRadius: 11 }}
    >
      <View layout={{ width: 6, height: 6 }} style={{ background: color, cornerRadius: 3 }} />
      {props.count !== undefined && props.count > 1 ? (
        <Text fontSize={12} fontWeight="semibold" color={color}>
          {String(props.count)}
        </Text>
      ) : null}
      <Text fontSize={12} fontWeight="medium" color={color} numberOfLines={1}>
        {studioStatusLabel(props.kind, m)}
      </Text>
    </View>
  );
}

/** The pill for a whole Studio: its most urgent status and how many threads share it. */
export function StudioSummaryPill(props: { readonly summary: StudioSummaryKinds }) {
  return props.summary.topKind === null ? null : (
    <StudioSignalPill kind={props.summary.topKind} count={summaryCount(props.summary)} />
  );
}

/** One of a Studio's threads: its state, title, project when it runs elsewhere, and pill. */
export function StudioThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle?: string | undefined;
  readonly selected?: boolean;
  /** Sits beside the pressable row, so its own taps never open the thread. */
  readonly accessory?: ReactNode;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { thread } = props;
  const kind = resolveStudioThreadStatusKind(thread, threadLastVisitedAt(thread));
  return (
    <View
      layout={{ flexDirection: "row", alignItems: "center" }}
      {...(props.selected === true ? { style: { background: theme.splitSelection } } : {})}
    >
      <Pressable
        onPress={props.onPress}
        layout={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          minHeight: 44,
          paddingLeft: 16,
          paddingRight: props.accessory === undefined ? 16 : 4,
          paddingTop: 6,
          paddingBottom: 6,
        }}
      >
        <Icon
          name={thread.settledAt === null ? "arrow.triangle.branch" : "checkmark.circle"}
          size={15}
          color={kind === null ? theme.iconMuted : studioStatusColor(theme, kind)}
        />
        <Text
          fontSize={15}
          color={theme.foreground}
          numberOfLines={1}
          ellipsizeMode="tail"
          layout={{ flex: 1 }}
        >
          {thread.title}
        </Text>
        {props.projectTitle === undefined ? null : (
          <Text
            fontSize={12}
            color={theme.muted}
            numberOfLines={1}
            ellipsizeMode="tail"
            layout={{ flexShrink: 1, maxWidth: 110 }}
          >
            {props.projectTitle}
          </Text>
        )}
        {kind === null ? null : <StudioSignalPill kind={kind} />}
      </Pressable>
      {props.accessory}
    </View>
  );
}

/** Single-select horizontal chip row for Studio environment and thread filters. */
export function StudioFilterChips<T extends string>(props: {
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly selected: T;
  readonly onSelect: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {props.options.map((option) => {
        const active = option.value === props.selected;
        return (
          <Pressable
            key={option.value}
            onPress={() => props.onSelect(option.value)}
            layout={{ paddingHorizontal: 12, paddingVertical: 6 }}
            style={{
              background: active ? theme.primary : theme.groupedCard,
              cornerRadius: 999,
            }}
          >
            <Text
              fontSize={13}
              fontWeight={active ? "semibold" : "medium"}
              color={active ? theme.primaryForeground : theme.foreground}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
