import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { View } from "react-native";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  threadTitleSnoozes,
  threadTitleActions,
  threadTitleDeadline,
} from "@t3tools/client-runtime/state/thread-list";
import {
  isStudioNeedsYouKind,
  type StudioThreadStatusKind,
} from "@t3tools/client-runtime/studio-threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { useNowAfter } from "../../lib/clock";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { useThreadListNow } from "./use-thread-list-now";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppBar } from "../../components/ui/AppBar";
import { useControlTheme } from "../../components/ui/useControlTheme";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { useThreadServersMenu } from "./useThreadServersMenu";

/** What the header offers on a thread that belongs to a Studio. */
export type ThreadHeaderStudio =
  | {
      readonly kind: "main";
      readonly status: StudioThreadStatusKind | null;
      /** How many of the Studio's threads share the status. */
      readonly count: number;
      readonly onOpenInspector: (tab: "threads" | "context") => void;
    }
  | {
      readonly kind: "child";
      readonly title: string;
      readonly onOpenMainChat: () => void;
    };

const STUDIO_ICON = "square.stack.3d.up";

function useStudioHeaderAction(
  studio: ThreadHeaderStudio | undefined,
  inspectorVisible: boolean,
  closeInspector: () => void,
): AppBarAction | null {
  const gt = useGT();
  const { colors } = useControlTheme();
  if (studio === undefined) return null;
  if (studio.kind === "child") {
    return {
      accessibilityLabel: gt`Studio main chat`,
      icon: STUDIO_ICON,
      subtitle: studio.title,
      separateBackground: false,
      onPress: studio.onOpenMainChat,
    };
  }
  const { status: kind, count } = studio;
  const { label, tintColor } = (() => {
    if (kind === null) return { label: null };
    if (isStudioNeedsYouKind(kind)) {
      return { label: gt`${{ count }} needs you`, tintColor: colors["--color-warning-foreground"] };
    }
    switch (kind) {
      case "waiting":
        return { label: gt`${{ count }} waiting` };
      case "limited":
        return { label: gt`${{ count }} limited`, tintColor: colors["--color-warning-foreground"] };
      case "failed":
        return { label: gt`${{ count }} failed`, tintColor: colors["--color-danger-foreground"] };
      case "done":
        return { label: gt`${{ count }} ready` };
      default:
        return { label: gt`${{ count }} live`, tintColor: colors["--color-primary-text"] };
    }
  })();
  return {
    accessibilityLabel: inspectorVisible
      ? gt`Close Studio threads`
      : label === null
        ? gt`Studio threads`
        : gt`Studio threads, ${{ status: label }}`,
    icon: STUDIO_ICON,
    selected: inspectorVisible,
    ...(tintColor === undefined ? {} : { tintColor }),
    separateBackground: false,
    onPress: inspectorVisible ? closeInspector : () => studio.onOpenInspector("threads"),
  };
}

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly activityMenu?: AppBarMenu | null;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly studio?: ThreadHeaderStudio | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serversMenu = useThreadServersMenu(
    {
      environmentId,
      threadId: ThreadId.make(props.gitControls.threadId),
    },
    terminalMenu !== null,
  );
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const thread = !denied && serverConfig ? props.thread : undefined;
  const triage = useThreadListActions();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const listNow = useThreadListNow(thread ? [thread] : []);
  const gateNow = useNowAfter(threadTitleDeadline(thread ?? null));
  const now = new Date(Math.max(Date.parse(listNow), gateNow)).toISOString();
  const menu = thread && threadTitleActions(thread, now);
  const snoozeKey = thread && menu?.snooze ? `${environmentId}:${thread.id}` : null;
  if (customFor !== null && customFor !== snoozeKey) setCustomFor(null);
  const titleMenu: AppBarMenuItem[] = [];
  if (thread && menu && serverConfig) {
    const pin = menu.pin;
    titleMenu.push({
      id: pin,
      ...(pin === "pinThread"
        ? { title: gt({ context: "verb, thread action" })`Pin`, icon: "pin" }
        : { title: gt({ context: "verb, thread action" })`Unpin`, icon: "pin.slash" }),
      onPress: () => void triage[pin](thread),
    });
    if (snoozeKey) {
      const date = new Date(now);
      const choices = threadTitleSnoozes(date, serverConfig.settings.snoozePresets, m);
      titleMenu.push({
        id: `${snoozeKey}:${date.toDateString()}`,
        title: gt`Snooze until`,
        icon: "clock",
        items: [
          ...choices.map(({ pick, ...item }) => ({
            ...item,
            onPress: () => {
              const until = pick();
              if (until) void triage.snoozeThread(thread, until);
              else
                Dialog.alert(
                  gt`Could not snooze thread`,
                  gt`That snooze time has passed. Choose another time.`,
                );
            },
          })),
          {
            id: "custom",
            title: gt({ context: "custom snooze time" })`Custom…`,
            onPress: () => setCustomFor(snoozeKey),
          },
        ],
      });
    }
    const id = menu.primary;
    const settle = { title: gt({ context: "verb, thread action" })`Settle`, icon: "checkmark" };
    const action =
      id === "unsnoozeThread"
        ? { title: gt`Wake thread`, icon: "clock" }
        : id === "unsettleThread"
          ? {
              title: gt({ context: "verb, thread action" })`Un-settle`,
              icon: "arrow.uturn.backward",
            }
          : settle;
    titleMenu.push({ id, ...action, onPress: () => void triage[id](thread) });
    if (menu.settleSnoozed) {
      titleMenu.push({
        id: "settleThread",
        ...settle,
        onPress: () => void triage.settleThread(thread),
      });
    }
  }
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const studio = props.studio;
  const studioAction = useStudioHeaderAction(
    studio,
    props.inspectorMode === "studio" && panes.auxiliaryPaneVisible,
    toggleAuxiliaryPane,
  );
  const actions: AppBarAction[] = studioAction ? [studioAction] : [];
  const menuItems: AppBarMenuItem[] = [];
  if (studio?.kind === "main") {
    menuItems.push({
      id: "studio-context",
      title: gt`Studio context & instructions`,
      icon: "text.alignleft",
      onPress: () => studio.onOpenInspector("context"),
    });
  }
  if (props.hasThreadCwd) {
    const title = filesVisible ? gt`Close files` : gt`Open files`;
    const files = {
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    } as const;
    // The Studio button takes this one's place in the bar, so the title keeps its width.
    if (studioAction) menuItems.push({ ...files, id: "thread-files", title });
    else actions.push({ ...files, accessibilityLabel: title, separateBackground: false });
  }
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, atomCommandFailureMessage(result, m));
        }
      },
    });
  }
  const terminalActions =
    terminalMenu && serversMenu
      ? { ...terminalMenu, items: [...terminalMenu.items, serversMenu] }
      : terminalMenu;
  menuItems.push(...(props.activityMenu?.items ?? []));
  const isStudioMain = studio?.kind === "main";
  if (isStudioMain && terminalActions) {
    menuItems.push({
      id: "studio-terminal",
      title: terminalActions.title,
      icon: "terminal",
      items: terminalActions.items,
    });
  }
  const threadMenu: AppBarMenu | null = isStudioMain
    ? menuItems.length > 0 || (gitMenu?.items.length ?? 0) > 0
      ? {
          title: gt`More actions`,
          icon: "ellipsis",
          items: [...menuItems, ...(gitMenu?.items ?? [])],
        }
      : null
    : gitMenu
      ? { ...gitMenu, items: [...menuItems, ...gitMenu.items] }
      : menuItems.length > 0
        ? { title: gt`More actions`, icon: "ellipsis", items: menuItems }
        : null;
  const menus = [threadMenu, isStudioMain ? null : terminalActions].filter(
    (menu): menu is AppBarMenu => menu != null,
  );

  const bar = (
    <AppBar
      title={props.title}
      titleMenu={{ items: titleMenu, paneWidth: panes.contentPaneWidth }}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
  if (!thread || !customFor || customFor !== snoozeKey) return bar;
  return (
    <>
      {bar}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 1 }}>
        <CustomSnoozeSheet
          onClose={() => setCustomFor(null)}
          onSnooze={(until) => void triage.snoozeThread(thread, until)}
        />
      </View>
    </>
  );
}
