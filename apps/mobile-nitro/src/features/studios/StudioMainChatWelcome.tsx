import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  STUDIO_FILES_DIR,
  STUDIO_INSTRUCTIONS_PATH,
  STUDIO_MEMORY_DIR,
  studioDirectoryEntries,
} from "@t3tools/client-runtime/studio-files";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, part, plural } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { environmentProjects } from "../../state/threads.ts";
import { useBottomInset } from "../../ui/bottomInsets.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { StudioThreadRow } from "./StudioSignalPill.tsx";
import { studioThreadsAtom } from "./studioState.ts";

const RECENT_THREADS = 3;

interface WelcomeProps {
  readonly studioRef: ScopedProjectRef;
  readonly left: number;
  readonly right: number;
  readonly onOpenInspector: (tab: "threads" | "context") => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}

/** What a Studio's empty main chat shows: its context, and threads to go back to. */
export function StudioMainChatWelcome(props: WelcomeProps) {
  const studio = useAtomValue(environmentProjects.projectAtom(props.studioRef));
  return studio === null ? null : <Welcome {...props} studio={studio} />;
}

function Welcome(props: WelcomeProps & { readonly studio: EnvironmentProject }) {
  const theme = useTheme();
  const m = useMessages();
  const top = useSafeArea("top").top;
  const bottomInset = useBottomInset();
  const { studio } = props;
  const { environmentId } = props.studioRef;
  const { children } = useAtomValue(studioThreadsAtom(props.studioRef));
  const cwd = studio.workspaceRoot;
  const instructions = AsyncResult.getOrElse(
    useAtomValue(
      projectEnvironment.readFile({
        environmentId,
        input: { cwd, relativePath: STUDIO_INSTRUCTIONS_PATH },
      }),
    ),
    () => null,
  );
  const files = AsyncResult.getOrElse(
    useAtomValue(
      projectEnvironment.listEntries({
        environmentId,
        input: { cwd, directoryPath: STUDIO_FILES_DIR },
      }),
    ),
    () => null,
  );
  const memory = AsyncResult.getOrElse(
    useAtomValue(
      projectEnvironment.listEntries({
        environmentId,
        input: { cwd, directoryPath: STUDIO_MEMORY_DIR },
      }),
    ),
    () => null,
  );

  const hasInstructions =
    instructions?.exists === true &&
    typeof instructions.contents === "string" &&
    instructions.contents.trim() !== "";
  const linkedCount = (studio.linkedProjectIds?.length ?? 0) + (studio.trackedFolders?.length ?? 0);
  const fileCount = studioDirectoryEntries(files?.entries ?? []).length;
  const memoryCount = studioDirectoryEntries(memory?.entries ?? []).length;
  const recent = children.slice(0, RECENT_THREADS);
  const openContext = () => props.onOpenInspector("context");

  return (
    <View
      layout={{
        position: "absolute",
        top,
        left: props.left,
        right: props.right,
        bottom: bottomInset + 84,
      }}
    >
      <ScrollView contentInsetAdjustmentBehavior="never" layout={{ flex: 1 }}>
        <ScrollViewContent
          layout={{
            gap: 20,
            paddingTop: 24,
            paddingBottom: 24,
            paddingLeft: 20,
            paddingRight: 20,
          }}
        >
          <View layout={{ gap: 6 }}>
            <Text fontSize={26} fontWeight="bold" color={theme.foreground} numberOfLines={2}>
              {studio.title}
            </Text>
            <Text fontSize={15} color={theme.secondary} numberOfLines={0}>
              {m(msg("Here's where everything in this Studio lives."))}
            </Text>
          </View>
          <GroupedSection title={m(msg("Your context"))}>
            <GroupedRow
              icon="folder"
              title={
                linkedCount > 0
                  ? m(
                      msg`${plural({ count: linkedCount }, { one: part`${{ count: linkedCount }} linked project or folder`, other: part`${{ count: linkedCount }} linked projects & folders` })}`,
                    )
                  : m(msg("Linked projects & folders"))
              }
              chevron
              onPress={openContext}
            />
            <GroupedRow
              icon="doc.text"
              title={
                hasInstructions
                  ? m(msg({ context: "noun, a Studio's standing instructions" })`Instructions`)
                  : m(msg("Add instructions"))
              }
              chevron
              onPress={openContext}
            />
            <GroupedRow
              icon="brain"
              title={
                memoryCount > 0
                  ? m(
                      msg`${plural({ count: memoryCount }, { one: part`${{ count: memoryCount }} memory file`, other: part`${{ count: memoryCount }} memory files` })}`,
                    )
                  : m(msg({ context: "noun, notes an agent keeps" })`Memory`)
              }
              chevron
              onPress={openContext}
            />
            <GroupedRow
              icon="folder.fill"
              title={
                fileCount > 0
                  ? m(
                      msg`${plural({ count: fileCount }, { one: part`${{ count: fileCount }} file or note`, other: part`${{ count: fileCount }} files & notes` })}`,
                    )
                  : m(msg("Files & notes"))
              }
              chevron
              onPress={openContext}
            />
            <GroupedRow
              icon="list.bullet"
              title={
                children.length > 0
                  ? m(
                      msg`${plural({ count: children.length }, { one: part`${{ count: children.length }} Studio thread`, other: part`${{ count: children.length }} Studio threads` })}`,
                    )
                  : m(msg("Threads"))
              }
              chevron
              onPress={() => props.onOpenInspector("threads")}
            />
          </GroupedSection>
          <Text fontSize={15} lineHeight={21} color={theme.secondary} numberOfLines={0}>
            {m(
              msg(
                "I'll keep track of the work here, split bigger tasks into parallel threads, and flag anything that needs you. Just ask below to get started.",
              ),
            )}
          </Text>
          {recent.length === 0 ? null : (
            <GroupedSection title={m(msg("Pick up where you left off"))}>
              {recent.map((thread) => (
                <StudioThreadRow
                  key={thread.id}
                  thread={thread}
                  onPress={() => props.onOpenThread(thread)}
                />
              ))}
            </GroupedSection>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}
