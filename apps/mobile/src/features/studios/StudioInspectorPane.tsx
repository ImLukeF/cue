import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SheetPane } from "../../components/ui/SheetPane";
import { useProject } from "../../state/entities";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { StudioContextTab } from "./StudioContextTab";
import { StudioThreadsTab } from "./StudioThreadsTab";

export interface StudioInspectorPaneProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly mainThreadId: ThreadId;
  readonly initialTab?: "threads" | "context";
  readonly onOpenThread: (threadId: ThreadId) => void;
  /** `relativePath` is relative to the Studio's folder. */
  readonly onOpenFile: (relativePath: string) => void;
  readonly onNewStudioThread: () => void;
  readonly onDeletedStudio?: () => void;
}

export function StudioInspectorPane(props: StudioInspectorPaneProps) {
  const gt = useGT();
  const studio = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const closeInspectorSheet = use(InspectorSheetContext);
  const [tab, setTab] = useState(props.initialTab ?? "threads");
  const leave = (then: () => void) => {
    if (closeInspectorSheet === null) then();
    else closeInspectorSheet(then);
  };

  const tabs = (
    <SegmentedControl
      role="tab"
      options={[
        { value: "threads", label: gt({ context: "tab, list of chat threads" })`Threads` },
        { value: "context", label: gt({ context: "tab, what a Studio knows" })`Context` },
      ]}
      selected={tab}
      onSelect={setTab}
    />
  );

  return (
    <SheetPane surface="screen">
      <AppBar title={gt({ context: "screen title" })`Studio`} subtitle={studio?.title ?? null} />
      <ScreenContent surface="screen" insetHorizontal>
        {studio === null || !isStudioProject(studio) ? (
          <View className="flex-1 justify-center">
            <EmptyState
              variant="plain"
              title={gt`Studio unavailable`}
              detail={gt`It was deleted or converted to a project.`}
            />
          </View>
        ) : tab === "threads" ? (
          <StudioThreadsTab
            studio={studio}
            header={tabs}
            onOpenThread={(threadId) => leave(() => props.onOpenThread(threadId))}
            onNewStudioThread={() => leave(props.onNewStudioThread)}
          />
        ) : (
          <StudioContextTab
            studio={studio}
            header={tabs}
            onOpenFile={(path) => leave(() => props.onOpenFile(path))}
            onDeletedStudio={() => leave(() => props.onDeletedStudio?.())}
          />
        )}
      </ScreenContent>
    </SheetPane>
  );
}
