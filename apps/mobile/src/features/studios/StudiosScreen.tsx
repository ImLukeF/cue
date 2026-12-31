import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { resolveStudioSummaryKinds } from "@t3tools/client-runtime/studio-threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import { part, plural, T, useGT, Var } from "gt-react-native";
import { use, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { Menu } from "../../components/ui/Menu";
import { usePaneRole } from "../../components/ui/Pane";
import { RowPressable } from "../../components/ui/RowPressable";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { uuidv4 } from "../../lib/uuid";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useProjects } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useWorkspaceState } from "../../state/workspace";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import type { PullRequestFilterMenu } from "../pull-requests/PullRequestListFilters";
import { openSettings } from "../settings/settings-navigation";
import {
  linkedThreadProjectTitle,
  studioChildThreads,
  threadLastVisitedAt,
  useStudioThreadShells,
} from "./studioData";
import { StudioIcon } from "./StudioIcon";
import { StudioOverflowMenu } from "./StudioOverflowMenu";
import { StudioStatusPill } from "./StudioStatusPill";
import { StudioThreadRow } from "./StudioThreadRow";
import { useStudioActions } from "./useStudioActions";

const PEEKING_THREADS = 3;

export interface StudiosScreenProps {
  readonly sidebar?: boolean;
  /** Places the list under a header of the caller's (the Android toolbar). */
  readonly renderFrame?: (filters: PullRequestFilterMenu | null, list: ReactNode) => ReactNode;
}

interface StudioEntry {
  readonly studio: EnvironmentProject;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}

type StudioListItem =
  | ({ readonly kind: "studio" } & StudioEntry)
  | { readonly kind: "archived-header"; readonly count: number }
  | { readonly kind: "archived"; readonly studio: EnvironmentProject };

const itemKey = (item: StudioListItem) =>
  item.kind === "archived-header"
    ? item.kind
    : `${item.kind}:${item.studio.environmentId}:${item.studio.id}`;

function StudioCard(
  props: StudioEntry & {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
    readonly onNewThread: (studio: EnvironmentProject) => void;
  },
) {
  const gt = useGT();
  const { studio, threads } = props;
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  const { setStudioArchived, convertToProject, deleteStudio } = useStudioActions();
  const mainThreadId = studio.studioMainThreadId;
  if (mainThreadId == null) return null;

  const { topKind, needsYouCount, activeCount, failedCount, completedCount } =
    resolveStudioSummaryKinds(threads, threadLastVisitedAt);
  const topCount = needsYouCount || activeCount || failedCount || completedCount || undefined;
  const linkedTitles = (studio.linkedProjectIds ?? []).flatMap(
    (id) =>
      props.projects.find(
        (project) => project.environmentId === studio.environmentId && project.id === id,
      )?.title ?? [],
  );
  const openStudio = () => props.onOpenThread(studio.environmentId, mainThreadId);
  const actions = [
    { id: "open", title: gt`Open Studio`, image: "arrow.up.right" },
    ...(canOperate
      ? [
          { id: "new-thread", title: gt`New thread in Studio`, image: "square.and.pencil" },
          { id: "archive", title: gt`Archive Studio`, image: "archivebox" },
          { id: "convert", title: gt`Convert to project`, image: "folder" },
          {
            id: "delete",
            title: gt`Delete Studio`,
            image: "trash",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];
  const runAction = (action: string) => {
    if (action === "open") openStudio();
    if (action === "new-thread") props.onNewThread(studio);
    if (action === "archive") setStudioArchived(studio, true);
    if (action === "convert") convertToProject(studio);
    if (action === "delete") deleteStudio(studio);
  };

  return (
    <View className="mx-4 mb-3 overflow-hidden rounded-2xl border border-border bg-card">
      <View className="flex-row items-center pr-1">
        <View className="min-w-0 flex-1">
          <Menu
            actions={actions}
            shouldOpenOnLongPress
            onPressAction={({ nativeEvent }) => runAction(nativeEvent.event)}
          >
            <RowPressable
              accessibilityRole="button"
              onPress={openStudio}
              className="min-h-16 flex-row items-center gap-3 py-3 pl-4 active:bg-subtle"
            >
              <StudioIcon studio={studio} />
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText numberOfLines={1} className="text-base font-t3-semibold">
                  {studio.title}
                </AppText>
                <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                  {linkedTitles.length > 0
                    ? linkedTitles.join(", ")
                    : threads.length === 0
                      ? gt`No threads yet`
                      : gt`${plural(
                          { count: threads.length },
                          {
                            one: part`${{ count: threads.length }} thread`,
                            other: part`${{ count: threads.length }} threads`,
                          },
                        )}`}
                </AppText>
              </View>
              {topKind !== null ? <StudioStatusPill kind={topKind} count={topCount} /> : null}
            </RowPressable>
          </Menu>
        </View>
        <StudioOverflowMenu
          accessibilityLabel={gt`Options for ${{ title: studio.title }}`}
          actions={actions}
          onSelect={runAction}
        />
      </View>
      {threads.length > 0 ? (
        <View className="border-t border-border-subtle py-1">
          {threads.slice(0, PEEKING_THREADS).map((thread) => (
            <StudioThreadRow
              key={thread.id}
              thread={thread}
              projectTitle={linkedThreadProjectTitle(thread, studio.id, props.projects)}
              onPress={() => props.onOpenThread(thread.environmentId, thread.id)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ArchivedStudioRow({ studio }: { readonly studio: EnvironmentProject }) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  const { setStudioArchived } = useStudioActions();
  return (
    <View className="mx-4 mb-2 min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2">
      <StudioIcon studio={studio} />
      <AppText
        numberOfLines={1}
        className="min-w-0 flex-1 text-base font-t3-medium text-foreground-muted"
      >
        {studio.title}
      </AppText>
      {canOperate ? (
        <Button
          size="compact"
          label={gt`Restore`}
          accessibilityLabel={gt`Restore ${{ title: studio.title }}`}
          onPress={() => setStudioArchived(studio, false)}
        />
      ) : null}
    </View>
  );
}

/** The Studios tab: every Studio with the threads that most need a look. */
export function StudiosScreen(props: StudiosScreenProps) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const paneRole = usePaneRole();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const { state } = useWorkspaceState();
  const navigation = useNavigation();
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  // In split view the list is the sidebar beside this route.
  if (layout.usesSplitView && primaryColumn === null && !sidebar) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={state.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }
  return <StudiosList sidebar={sidebar} renderFrame={props.renderFrame} />;
}

function StudiosList({ sidebar, renderFrame }: StudiosScreenProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.tabs.studios)!;
  const projects = useProjects();
  const threads = useStudioThreadShells();
  const { state: connections } = useWorkspaceState();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("studios"));
  const [showArchived, setShowArchived] = useState(false);
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });

  const query = tab.searchMode === "resting" ? "" : tab.query.trim().toLowerCase();
  const studios = projects
    .filter((project) => isStudioProject(project))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const active = studios
    .filter((studio) => studio.archivedAt == null)
    .map((studio) => ({ studio, threads: studioChildThreads(threads, studio) }));
  const matching = active.filter(
    (entry) =>
      entry.studio.title.toLowerCase().includes(query) ||
      entry.threads.some((thread) => thread.title.toLowerCase().includes(query)),
  );
  const archived = studios.filter(
    (studio) => studio.archivedAt != null && studio.title.toLowerCase().includes(query),
  );
  const archivedOpen = showArchived || query.length > 0;
  const items: ReadonlyArray<StudioListItem> = [
    ...matching.map((entry) => ({ kind: "studio" as const, ...entry })),
    ...(archived.length > 0 ? [{ kind: "archived-header" as const, count: archived.length }] : []),
    ...(archivedOpen ? archived.map((studio) => ({ kind: "archived" as const, studio })) : []),
  ];

  const openThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    Keyboard.dismiss();
    selectDetail({ name: "Thread", params: { environmentId, threadId } });
  };
  const newThread = (studio: EnvironmentProject) =>
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(studio.environmentId),
          projectId: String(studio.id),
          title: studio.title,
        },
      },
    });
  const newStudio = () => navigation.navigate("NewStudio");

  const emptyState =
    query.length > 0 ? (
      <EmptyState
        variant="plain"
        title={gt`No results`}
        detail={gt`No Studio or thread matches your search.`}
      />
    ) : !connections.hasConnections ? (
      <EmptyState
        variant="plain"
        title={gt`Connect an environment`}
        detail={gt`Studios live on your connected machines.`}
        actionLabel={gt`Add environment`}
        onAction={() => openSettings(navigation, "SettingsEnvironmentNew")}
      />
    ) : connections.hasPendingShellSnapshot && !connections.hasLoadedShellSnapshot ? (
      <View className="items-center py-12">
        <AppActivityIndicator colorClassName="accent-icon" />
      </View>
    ) : (
      <EmptyState
        variant="plain"
        title={gt`No Studios yet`}
        detail={gt`A Studio keeps related threads, files and instructions together.`}
        actionLabel={gt`New Studio`}
        onAction={newStudio}
      />
    );

  const list = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={items}
        extraData={projects}
        keyExtractor={itemKey}
        getItemType={(item) => item.kind}
        estimatedItemSize={200}
        alwaysBounceVertical
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => {
          workspace.recordScrollOffset(
            "studios",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View className="min-h-14 flex-row items-center justify-between pl-5 pr-3">
            {/* A frame brings its own app bar with the title. */}
            {renderFrame ? (
              <View />
            ) : (
              <AppText accessibilityRole="header" className="text-xl font-t3-bold">
                <T>Studios</T>
              </AppText>
            )}
            <IconButton icon="plus" accessibilityLabel={gt`New Studio`} onPress={newStudio} />
          </View>
        }
        ListEmptyComponent={emptyState}
        renderItem={({ item }) => {
          if (item.kind === "archived") return <ArchivedStudioRow studio={item.studio} />;
          if (item.kind === "archived-header") {
            return (
              <RowPressable
                accessibilityRole="button"
                accessibilityState={{ expanded: archivedOpen }}
                disabled={query.length > 0}
                onPress={() => setShowArchived((shown) => !shown)}
                className="min-h-11 flex-row items-center gap-1.5 px-5"
              >
                <AppText className="text-sm font-t3-medium text-foreground-muted">
                  <T>
                    Archived (<Var>{item.count}</Var>)
                  </T>
                </AppText>
                <SymbolView
                  name={archivedOpen ? "chevron.down" : "chevron.right"}
                  size={11}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                />
              </RowPressable>
            );
          }
          return (
            <StudioCard
              studio={item.studio}
              threads={item.threads}
              projects={projects}
              onOpenThread={openThread}
              onNewThread={newThread}
            />
          );
        }}
      />
    </View>
  );
  return renderFrame ? renderFrame(null, list) : list;
}
