import { LegendList } from "@legendapp/list/react-native";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  studioThreadBucket,
  type StudioThreadBucket,
} from "@t3tools/client-runtime/studio-threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactElement } from "react";
import { Platform, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { SearchField } from "../../components/ui/SearchField";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProjects } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadCanArchive } from "../home/threadArchive";
import { useThreadListActions } from "../home/useThreadListActions";
import { linkedThreadProjectTitle, studioChildThreads, useStudioThreadShells } from "./studioData";
import { StudioOverflowMenu } from "./StudioOverflowMenu";
import { StudioThreadRow } from "./StudioThreadRow";

const BUCKETS = ["needs-you", "active", "idle", "resolved"] as const;
const FILTERS = ["all", "needs-you", "active", "resolved"] as const;

const LABELS = {
  all: msg({ context: "thread filter" })`All`,
  "needs-you": msg({ context: "thread group, waiting for the user" })`Needs you`,
  active: msg({ context: "thread group, an agent is working" })`Active`,
  idle: msg({ context: "thread group, nothing is running" })`Idle`,
  resolved: msg({ context: "thread group" })`Resolved`,
} as const;

type ThreadListItem =
  | { readonly kind: "header"; readonly bucket: StudioThreadBucket; readonly count: number }
  | {
      readonly kind: "thread";
      readonly thread: EnvironmentThreadShell;
      readonly bucket: StudioThreadBucket;
      readonly first: boolean;
      readonly last: boolean;
    };

export function StudioThreadsTab(props: {
  readonly studio: EnvironmentProject;
  /** The inspector's tab switch, which scrolls with the list. */
  readonly header: ReactElement;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onNewStudioThread: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { studio } = props;
  const insets = useSafeAreaInsets();
  const projects = useProjects();
  const threads = studioChildThreads(useStudioThreadShells(), studio);
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  const { archiveThread, settleThread, unsettleThread } = useThreadListActions();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const searchRef = useRef<TextInputInstance>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const matching = threads.filter((thread) => thread.title.toLowerCase().includes(normalizedQuery));
  const items = BUCKETS.flatMap((bucket): ReadonlyArray<ThreadListItem> => {
    if (filter !== "all" && filter !== bucket) return [];
    const rows = matching.filter((thread) => studioThreadBucket(thread) === bucket);
    if (rows.length === 0) return [];
    return [
      { kind: "header", bucket, count: rows.length },
      ...rows.map((thread, index) => ({
        kind: "thread" as const,
        thread,
        bucket,
        first: index === 0,
        last: index === rows.length - 1,
      })),
    ];
  });

  const threadMenu = (thread: EnvironmentThreadShell, bucket: StudioThreadBucket) => (
    <StudioOverflowMenu
      accessibilityLabel={gt`Options for ${{ title: thread.title }}`}
      actions={[
        bucket === "resolved"
          ? { id: "reopen", title: gt`Reopen`, image: "arrow.uturn.backward" }
          : {
              id: "resolve",
              title: gt`Mark resolved`,
              image: "checkmark.circle",
              attributes: { disabled: bucket !== "idle" },
            },
        {
          id: "archive",
          title: gt({ context: "button, archives a thread" })`Archive`,
          image: "archivebox",
          attributes: { disabled: !threadCanArchive(thread.runtime) },
        },
      ]}
      onSelect={(action) => {
        if (action === "reopen") void unsettleThread(thread);
        if (action === "resolve") void settleThread(thread);
        if (action === "archive") void archiveThread(thread);
      }}
    />
  );

  return (
    <LegendList
      data={items}
      keyExtractor={(item) =>
        item.kind === "header" ? `header:${item.bucket}` : `thread:${item.thread.id}`
      }
      getItemType={(item) => item.kind}
      estimatedItemSize={48}
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 16) + 8,
      }}
      ListHeaderComponent={
        <View className="gap-3">
          {props.header}
          <View className="flex-row items-center gap-2">
            <SearchField
              autoFocus={false}
              inputRef={searchRef}
              accessibilityLabel={gt`Search Studio threads`}
              clearAccessibilityLabel={gt`Clear search`}
              placeholder={gt`Search threads`}
              value={query}
              onChangeText={setQuery}
            />
            {canOperate ? (
              <IconButton
                icon="plus"
                accessibilityLabel={gt`New thread in Studio`}
                onPress={props.onNewStudioThread}
              />
            ) : null}
          </View>
          <View className="flex-row flex-wrap gap-2">
            {FILTERS.map((value) => (
              <Chip
                key={value}
                label={m(LABELS[value])}
                selected={filter === value}
                onPress={() => setFilter(value)}
              />
            ))}
          </View>
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          variant="plain"
          title={threads.length === 0 ? gt`No threads yet` : gt`No matching threads`}
          detail={
            threads.length === 0
              ? gt`Threads started in this Studio appear here.`
              : gt`Try another filter or search.`
          }
        />
      }
      renderItem={({ item }) =>
        item.kind === "header" ? (
          <AppText
            accessibilityRole="header"
            className="px-2 pb-2 pt-5 text-xs font-t3-medium text-foreground-muted"
          >
            {`${m(LABELS[item.bucket])} · ${item.count}`}
          </AppText>
        ) : (
          <StudioThreadRow
            thread={item.thread}
            projectTitle={linkedThreadProjectTitle(item.thread, studio.id, projects)}
            onPress={() => props.onOpenThread(item.thread.id)}
            trailing={canOperate ? threadMenu(item.thread, item.bucket) : undefined}
            className={cn(
              "overflow-hidden bg-grouped-card",
              item.first ? "rounded-t-2xl" : "border-t border-border-subtle",
              item.last && "rounded-b-2xl",
            )}
          />
        )
      }
    />
  );
}
