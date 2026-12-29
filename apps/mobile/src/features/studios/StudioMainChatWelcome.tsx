import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  STUDIO_FILES_DIR,
  STUDIO_INSTRUCTIONS_PATH,
  STUDIO_MEMORY_DIR,
  studioDirectoryEntries,
} from "@t3tools/client-runtime/studio-files";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { useProject, useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { linkedThreadProjectTitle, studioChildThreads, useStudioThreadShells } from "./studioData";
import { StudioIcon } from "./StudioIcon";
import { StudioThreadRow } from "./StudioThreadRow";

export interface StudioMainChatWelcomeProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly mainThreadId: ThreadId;
  readonly onOpenStudioInspector: (tab: "threads" | "context") => void;
  readonly onOpenChildThread: (threadId: ThreadId) => void;
}

function ContextRow(props: {
  readonly icon: AppSymbolName;
  readonly surface: string;
  readonly tint: string;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <RowPressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="min-h-12 flex-row items-center gap-3 px-4 py-2 active:bg-subtle"
    >
      <View className={cn("size-7 items-center justify-center rounded-lg", props.surface)}>
        <SymbolView name={props.icon} size={14} tintColorClassName={props.tint} type="monochrome" />
      </View>
      <AppText numberOfLines={1} className="min-w-0 flex-1 text-sm font-t3-medium">
        {props.label}
      </AppText>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-chevron"
        type="monochrome"
      />
    </RowPressable>
  );
}

/** Files and folders at the top of a Studio folder. Reads as 0 until the folder exists. */
function useFileCount(studio: EnvironmentProject, directoryPath: string): number {
  return useAtomValue(
    projectEnvironment.listEntries({
      environmentId: studio.environmentId,
      input: { cwd: studio.workspaceRoot, directoryPath },
    }),
    (result) =>
      AsyncResult.isSuccess(result) ? studioDirectoryEntries(result.value.entries).length : 0,
  );
}

export function StudioMainChatWelcome(props: StudioMainChatWelcomeProps) {
  const studio = useProject(scopeProjectRef(props.environmentId, props.projectId));
  if (studio === null || !isStudioProject(studio)) return null;
  return <StudioWelcomeContent {...props} studio={studio} />;
}

function StudioWelcomeContent({
  studio,
  ...props
}: StudioMainChatWelcomeProps & { readonly studio: EnvironmentProject }) {
  const gt = useGT();
  const projects = useProjects();
  const threads = studioChildThreads(useStudioThreadShells(), studio);
  const { environmentId, workspaceRoot: cwd } = studio;
  const hasInstructions = useAtomValue(
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: STUDIO_INSTRUCTIONS_PATH, allowMissing: true },
    }),
    (result) => AsyncResult.isSuccess(result) && result.value.contents.trim().length > 0,
  );
  const memoryCount = useFileCount(studio, STUDIO_MEMORY_DIR);
  const fileCount = useFileCount(studio, STUDIO_FILES_DIR);
  const linkedCount = studio.linkedProjectIds?.length ?? 0;
  const openContext = () => props.onOpenStudioInspector("context");
  const recent = threads.slice(0, 3);

  return (
    <View className="w-full max-w-xl gap-5 self-center px-5 py-8">
      <View className="gap-2">
        <View className="flex-row items-center gap-3">
          <StudioIcon studio={studio} />
          <AppText
            accessibilityRole="header"
            numberOfLines={2}
            className="min-w-0 flex-1 text-2xl font-t3-bold"
          >
            {studio.title}
          </AppText>
        </View>
        <AppText className="text-sm text-foreground-muted">
          <T>Everything in this Studio lives here.</T>
        </AppText>
      </View>

      <View className="overflow-hidden rounded-2xl border border-border bg-card py-1.5">
        <ContextRow
          icon="folder"
          surface="bg-adaptive-emerald-500-a12-a16"
          tint="accent-adaptive-emerald-600-400"
          label={
            linkedCount === 0
              ? gt`Link projects`
              : gt`${plural(
                  { count: linkedCount },
                  {
                    one: part`${{ count: linkedCount }} linked project`,
                    other: part`${{ count: linkedCount }} linked projects`,
                  },
                )}`
          }
          onPress={openContext}
        />
        <ContextRow
          icon="text.alignleft"
          surface="bg-adaptive-amber-500-a12-a16"
          tint="accent-adaptive-amber-700-300"
          label={hasInstructions ? gt`Instructions` : gt`Add instructions`}
          onPress={openContext}
        />
        <ContextRow
          icon="brain"
          surface="bg-adaptive-violet-500-a12-a16"
          tint="accent-adaptive-violet-600-400"
          label={
            memoryCount === 0
              ? gt`Memory`
              : gt`${plural(
                  { count: memoryCount },
                  {
                    one: part`${{ count: memoryCount }} memory file`,
                    other: part`${{ count: memoryCount }} memory files`,
                  },
                )}`
          }
          onPress={openContext}
        />
        <ContextRow
          icon="doc.text"
          surface="bg-adaptive-rose-500-a12-a16"
          tint="accent-adaptive-rose-600-400"
          label={
            fileCount === 0
              ? gt`Files & notes`
              : gt`${plural(
                  { count: fileCount },
                  {
                    one: part`${{ count: fileCount }} file or note`,
                    other: part`${{ count: fileCount }} files & notes`,
                  },
                )}`
          }
          onPress={openContext}
        />
        <ContextRow
          icon="bubble.left.and.bubble.right"
          surface="bg-adaptive-sky-500-a12-a16"
          tint="accent-adaptive-sky-600-400"
          label={
            threads.length === 0
              ? gt`Studio threads`
              : gt`${plural(
                  { count: threads.length },
                  {
                    one: part`${{ count: threads.length }} Studio thread`,
                    other: part`${{ count: threads.length }} Studio threads`,
                  },
                )}`
          }
          onPress={() => props.onOpenStudioInspector("threads")}
        />
      </View>

      {recent.length > 0 ? (
        <View className="overflow-hidden rounded-2xl border border-border bg-card pb-1.5 pt-3">
          <AppText className="px-4 pb-1 text-xs font-t3-medium text-foreground-muted">
            <T>Pick up where you left off</T>
          </AppText>
          {recent.map((thread) => (
            <StudioThreadRow
              key={thread.id}
              thread={thread}
              projectTitle={linkedThreadProjectTitle(thread, studio.id, projects)}
              onPress={() => props.onOpenChildThread(thread.id)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
