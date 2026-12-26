import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { deriveHomeEmptyState } from "@t3tools/client-runtime/state/workspace";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import { msg, part, plural } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import { useAtomValueWhileVisible } from "../../lib/useAtomValueWhileVisible.ts";
import { NAVIGATION_TAB_LABELS } from "../../navigation/navigationTabs.ts";
import { openAppLink, useSelectedSplitDetail } from "../../navigation/rootNavigation.ts";
import { selectSplitDetail, useIsSplitExpanded, useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { workspaceConnections, workspaceStateAtom } from "../../state/threadList.ts";
import { environmentProjects } from "../../state/threads.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { ContextMenu } from "../../ui/ContextMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ProjectFavicon } from "../../ui/ProjectFavicon.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { HomeEmptyState } from "../home/ThreadListParts.tsx";
import { StudioSummaryPill, StudioThreadRow } from "./StudioSignalPill.tsx";
import { studioSummary, studioThreadsAtom, updateStudio } from "./studioState.ts";

const PEEKED_THREADS = 3;
const CARD_RADIUS = 24;

/** The Studios tab: each Studio with its status and most urgent threads. */
export function StudiosScreen() {
  const theme = useTheme();
  const m = useMessages();
  const focused = useIsFocused();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const splitRole = useSplitRole();
  const splitExpanded = useIsSplitExpanded();
  const inSidebar = splitRole === "sidebar" && splitExpanded;
  const selected = useSelectedSplitDetail("StudiosTab");
  const selectedThreadKey =
    splitRole === "sidebar" && selected?.name === "Thread"
      ? `${String(selected.params.environmentId)}:${String(selected.params.threadId)}`
      : null;
  const projects = useAtomValueWhileVisible(environmentProjects.projectsAtom, focused);
  const environments = useAtomValueWhileVisible(workspaceConnections.environmentsAtom, focused);
  const workspaceState = useAtomValue(workspaceStateAtom);
  const [showArchived, setShowArchived] = useState(false);
  const bottomPadding = useListBottomPadding(16);

  const studios = projects
    .filter(isStudioProject)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const active = studios.filter((studio) => studio.archivedAt == null);
  const archived = studios.filter((studio) => studio.archivedAt != null);
  const environmentLabels = new Map(
    environments.map((entry) => [entry.environmentId, entry.environmentLabel]),
  );
  const projectTitles = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const newStudio = () => navigation.push("NewStudio", undefined);
  const openThread = (environmentId: EnvironmentId, threadId: ThreadId, title: string) =>
    selectSplitDetail<DetailRoutes, "Thread">(navigation, splitRole, "Thread", {
      environmentId,
      threadId,
      title,
      subtitle: "",
    });
  const background = inSidebar ? theme.drawer : theme.screen;
  // Without a project the workspace itself is still loading or missing an environment.
  const workspaceEmpty = deriveHomeEmptyState(workspaceState, projects.length, m);

  return (
    <View layout={{ flex: 1 }} style={{ background }}>
      <NavigationBar
        title={{ text: m(NAVIGATION_TAB_LABELS.studios) }}
        {...(environments.length === 0
          ? {}
          : {
              actions: {
                items: [{ id: "new", title: m(msg("New Studio")), systemImage: "plus" }],
                onSelect: newStudio,
              },
            })}
        railCompose
      />
      {studios.length === 0 ? (
        workspaceEmpty.loading || workspaceEmpty.showsAddEnvironment ? (
          <HomeEmptyState
            title={workspaceEmpty.title}
            detail={workspaceEmpty.detail}
            loading={workspaceEmpty.loading}
            sidebarPane={inSidebar}
            {...(workspaceEmpty.showsAddEnvironment
              ? {
                  action: {
                    label: m(msg("Add environment")),
                    onPress: () =>
                      openAppLink({ kind: "settings", screen: { name: "AddEnvironment" } }),
                  },
                }
              : {})}
          />
        ) : (
          <HomeEmptyState
            title={m(msg("No Studios yet"))}
            detail={m(
              msg(
                "One main chat runs each Studio, splits bigger work into parallel threads, and keeps context in one place.",
              ),
            )}
            sidebarPane={inSidebar}
            action={{ label: m(msg("New Studio")), onPress: newStudio }}
          />
        )
      ) : (
        <ScrollPage
          lazy
          gap={12}
          paddingTop={8}
          paddingBottom={bottomPadding}
          paddingHorizontal={16}
          background={background}
        >
          {active.map((studio) => (
            <StudioCard
              key={`${studio.environmentId}:${studio.id}`}
              studio={studio}
              visible={focused}
              environmentLabel={
                environments.length > 1 ? environmentLabels.get(studio.environmentId) : undefined
              }
              projectTitles={projectTitles}
              selectedThreadKey={selectedThreadKey}
              onOpenThread={openThread}
              onOpenInspector={(tab) =>
                navigation.push("StudioInspector", {
                  environmentId: studio.environmentId,
                  projectId: studio.id,
                  tab,
                })
              }
            />
          ))}
          {archived.length === 0 ? null : (
            <Pressable
              key="archived"
              onPress={() => setShowArchived((shown) => !shown)}
              layout={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                height: 44,
                paddingLeft: 8,
                paddingRight: 8,
              }}
            >
              <Text fontSize={14} fontWeight="medium" color={theme.muted} layout={{ flex: 1 }}>
                {m(msg`Archived (${{ count: archived.length }})`)}
              </Text>
              <Icon
                name={showArchived ? "chevron.down" : "chevron.right"}
                size={13}
                color={theme.chevron}
              />
            </Pressable>
          )}
          {showArchived
            ? archived.map((studio) => (
                <ArchivedStudio
                  key={`archived:${studio.environmentId}:${studio.id}`}
                  studio={studio}
                />
              ))
            : null}
        </ScrollPage>
      )}
    </View>
  );
}

function StudioCard(props: {
  readonly studio: EnvironmentProject;
  readonly visible: boolean;
  readonly environmentLabel: string | undefined;
  readonly projectTitles: ReadonlyMap<string, string>;
  readonly selectedThreadKey: string | null;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId, title: string) => void;
  readonly onOpenInspector: (tab: "threads" | "context") => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { studio } = props;
  const { environmentId } = studio;
  const ref = { environmentId, projectId: studio.id };
  const threads = useAtomValueWhileVisible(studioThreadsAtom(ref), props.visible);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const mainThreadId = studio.studioMainThreadId ?? null;
  const { children } = threads;
  const linked = (studio.linkedProjectIds ?? []).flatMap(
    (id) => props.projectTitles.get(`${environmentId}:${id}`) ?? [],
  );
  const subtitle = [
    ...(linked.length === 0 ? [] : [linked.join(", ")]),
    children.length === 0
      ? m(msg("No threads yet"))
      : m(
          msg`${plural({ count: children.length }, { one: part`${{ count: children.length }} thread`, other: part`${{ count: children.length }} threads` })}`,
        ),
    ...(props.environmentLabel === undefined ? [] : [props.environmentLabel]),
  ].join(" · ");
  const isSelected = (threadId: ThreadId) =>
    props.selectedThreadKey === scopedThreadKey({ environmentId, threadId });

  return (
    <View
      layout={{ overflow: "hidden", borderWidth: 1 }}
      style={{
        background: theme.groupedCard,
        borderColor: theme.borderSubtle,
        cornerRadius: CARD_RADIUS,
      }}
    >
      <ContextMenu
        items={[
          { id: "threads", title: m(msg("Threads")), systemImage: "list.bullet" },
          {
            id: "context",
            title: m(
              msg({ context: "noun, a Studio's instructions, projects and files" })`Context`,
            ),
            systemImage: "folder",
          },
          {
            id: "archive",
            title: m(msg("Archive Studio")),
            systemImage: "archivebox",
            disabled: !canOperate,
          },
        ]}
        onSelect={(id) => {
          if (id === "archive") void updateStudio(ref, { archived: true });
          else if (id === "threads" || id === "context") props.onOpenInspector(id);
        }}
      >
        <Pressable
          onPress={() => {
            if (mainThreadId !== null) {
              props.onOpenThread(environmentId, mainThreadId, studio.title);
            }
          }}
          layout={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16 }}
          {...(mainThreadId !== null && isSelected(mainThreadId)
            ? { style: { background: theme.splitSelection } }
            : {})}
        >
          <ProjectFavicon
            environmentId={environmentId}
            projectTitle={studio.title}
            workspaceRoot={studio.workspaceRoot}
            faviconPath={studio.faviconPath}
            projectIcon={studio.projectIcon}
            size={28}
          />
          <View layout={{ flex: 1, gap: 3 }}>
            <Text fontSize={17} fontWeight="semibold" color={theme.foreground} numberOfLines={1}>
              {studio.title}
            </Text>
            <Text fontSize={13} color={theme.muted} numberOfLines={1} ellipsizeMode="tail">
              {subtitle}
            </Text>
          </View>
          <StudioSummaryPill summary={studioSummary(threads)} />
        </Pressable>
      </ContextMenu>
      {children.length === 0 ? null : (
        <View layout={{ paddingBottom: 6 }}>
          {children.slice(0, PEEKED_THREADS).map((thread) => (
            <StudioThreadRow
              key={thread.id}
              thread={thread}
              selected={isSelected(thread.id)}
              projectTitle={
                thread.projectId === studio.id
                  ? undefined
                  : props.projectTitles.get(`${environmentId}:${thread.projectId}`)
              }
              onPress={() => props.onOpenThread(environmentId, thread.id, thread.title)}
            />
          ))}
          {children.length <= PEEKED_THREADS ? null : (
            <Pressable
              onPress={() => props.onOpenInspector("threads")}
              layout={{ height: 40, justifyContent: "center", paddingLeft: 41, paddingRight: 16 }}
            >
              <Text fontSize={14} color={theme.secondary}>
                {m(msg`View all ${{ count: children.length }} threads`)}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function ArchivedStudio(props: { readonly studio: EnvironmentProject }) {
  const theme = useTheme();
  const m = useMessages();
  const { studio } = props;
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: 16,
        paddingRight: 12,
        paddingTop: 10,
        paddingBottom: 10,
      }}
      style={{ background: theme.groupedCard, cornerRadius: CARD_RADIUS }}
    >
      <ProjectFavicon
        environmentId={studio.environmentId}
        projectTitle={studio.title}
        workspaceRoot={studio.workspaceRoot}
        faviconPath={studio.faviconPath}
        projectIcon={studio.projectIcon}
        size={24}
        opacity={0.6}
      />
      <Text fontSize={16} color={theme.secondary} numberOfLines={1} layout={{ flex: 1 }}>
        {studio.title}
      </Text>
      <Button
        compact
        label={m(msg({ context: "verb, bring back from the archive" })`Restore`)}
        disabled={!canOperate}
        onPress={() =>
          void updateStudio(
            { environmentId: studio.environmentId, projectId: studio.id },
            { archived: false },
          )
        }
      />
    </View>
  );
}
