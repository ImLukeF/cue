import { useAtomValue } from "@effect/atom-react";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
  shellSnapshotSequence,
} from "@t3tools/client-runtime/state/shell";
import {
  addStudioFiles,
  createStudioNote,
  STUDIO_FILES_DIR,
  STUDIO_INSTRUCTIONS_PATH,
  STUDIO_MEMORY_DIR,
  studioDirectoryEntries,
  studioEntryName,
  type StudioFileWrite,
  studioRootDocuments,
} from "@t3tools/client-runtime/studio-files";
import {
  studioThreadBucket,
  type StudioThreadBucket,
} from "@t3tools/client-runtime/studio-threads";
import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import type { ProjectEntry, ProjectReadFileResult } from "@t3tools/contracts/project";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, part, plural } from "gt-i18n";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentShell } from "../../state/environments.ts";
import { beginNewChat, selectNewChatProject } from "../../state/newChat.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  readUnloadedThreadCount,
} from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { fileIconName, Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, confirm, dismissKeyboard, prompt } from "../../ui/uikit.ts";
import { archiveThread, settleThread, unsettleThread } from "../home/threadListActions.ts";
import { Note, ToggleRow } from "../settings/controls.tsx";
import { pickStudioFiles } from "./pickStudioFiles.ts";
import { StudioFilterChips, StudioThreadRow } from "./StudioSignalPill.tsx";
import {
  reportStudioResult,
  studioEligibleProjectsAtom,
  studioThreadsAtom,
  updateStudio,
} from "./studioState.ts";

type ThreadFilter = "all" | Exclude<StudioThreadBucket, "idle">;

const BUCKETS: ReadonlyArray<StudioThreadBucket> = ["needs-you", "active", "idle", "resolved"];

/** A Studio's threads and context, as a sheet over its main chat or the Studios list. */
export function StudioInspectorScreen() {
  const params = useRoute().params as DetailRoutes["StudioInspector"];
  const m = useMessages();
  const studio = useAtomValue(
    environmentProjects.projectAtom({
      environmentId: params.environmentId,
      projectId: params.projectId,
    }),
  );
  if (studio === null || !isStudioProject(studio)) {
    return (
      <ScrollPage paddingTop={24} paddingHorizontal={20}>
        <Note>{m(msg("This Studio is no longer available."))}</Note>
      </ScrollPage>
    );
  }
  return <StudioInspector studio={studio} initialTab={params.tab ?? "threads"} />;
}

function StudioInspector(props: {
  readonly studio: EnvironmentProject;
  readonly initialTab: "threads" | "context";
}) {
  const { studio } = props;
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const [tab, setTab] = useState(props.initialTab);
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  const tabs = (
    <SegmentedControl
      key="tabs"
      options={[
        { value: "threads", label: m(msg("Threads")) },
        {
          value: "context",
          label: m(msg({ context: "noun, a Studio's instructions, projects and files" })`Context`),
        },
      ]}
      selected={tab}
      onSelect={setTab}
    />
  );
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        title={{ text: studio.title }}
        {...(canOperate
          ? {
              actions: {
                items: [{ id: "new-thread", title: m(msg("New thread")), systemImage: "plus" }],
                onSelect: () => {
                  beginNewChat();
                  selectNewChatProject(studio.environmentId, studio.id);
                  navigation.replace("NewChat");
                },
              },
            }
          : {})}
      />
      {tab === "threads" ? (
        <ThreadsPage studio={studio} tabs={tabs} canOperate={canOperate} />
      ) : (
        <ContextPage studio={studio} tabs={tabs} canOperate={canOperate} />
      )}
    </View>
  );
}

interface PageProps {
  readonly studio: EnvironmentProject;
  readonly tabs: React.ReactElement;
  readonly canOperate: boolean;
}

function ThreadsPage(props: PageProps) {
  const { studio, canOperate } = props;
  const { environmentId } = studio;
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { children } = useAtomValue(studioThreadsAtom({ environmentId, projectId: studio.id }));
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ThreadFilter>("all");

  const needle = query.trim().toLowerCase();
  const matching = children.filter(
    (thread) =>
      (needle === "" ||
        thread.title.toLowerCase().includes(needle) ||
        (thread.branch?.toLowerCase().includes(needle) ?? false)) &&
      (filter === "all" || studioThreadBucket(thread) === filter),
  );
  const labels: Readonly<Record<StudioThreadBucket, string>> = {
    "needs-you": m(msg("Needs you")),
    active: m(msg({ context: "threads that are working now" })`Active`),
    idle: m(msg({ context: "threads with nothing running" })`Idle`),
    resolved: m(msg({ context: "threads that are done" })`Resolved`),
  };
  const row = (thread: EnvironmentThreadShell) => (
    <StudioThreadRow
      key={thread.id}
      thread={thread}
      projectTitle={
        thread.projectId === studio.id
          ? undefined
          : projects.find(
              (project) =>
                project.environmentId === environmentId && project.id === thread.projectId,
            )?.title
      }
      accessory={
        canOperate ? <ThreadMenu thread={thread} bucket={studioThreadBucket(thread)} /> : undefined
      }
      onPress={() =>
        navigation.replace("Thread", {
          environmentId,
          threadId: thread.id,
          title: thread.title,
          subtitle: "",
        })
      }
    />
  );

  return (
    <ScrollPage lazy gap={16} paddingTop={12} paddingBottom={32} paddingHorizontal={20}>
      {props.tabs}
      {children.length === 0 ? null : (
        <View
          key="search"
          layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}
          style={{ background: theme.inputBackground, cornerRadius: 12 }}
        >
          <Icon name="magnifyingglass" size={15} color={theme.iconMuted} />
          <TextInput
            layout={{ flex: 1, height: 42 }}
            placeholder={m(msg("Search threads"))}
            defaultValue={query}
            onTextChanged={({ text }) => setQuery(text)}
          />
        </View>
      )}
      {children.length === 0 ? null : (
        <StudioFilterChips<ThreadFilter>
          key="filter"
          options={[
            { value: "all", label: m(msg({ context: "filter, every thread" })`All`) },
            { value: "needs-you", label: labels["needs-you"] },
            { value: "active", label: labels.active },
            { value: "resolved", label: labels.resolved },
          ]}
          selected={filter}
          onSelect={setFilter}
        />
      )}
      {matching.length === 0 ? (
        <Note key="empty">
          {children.length === 0 ? m(msg("No threads yet")) : m(msg("No matching threads"))}
        </Note>
      ) : null}
      {BUCKETS.map((bucket) => {
        const threads = matching.filter((thread) => studioThreadBucket(thread) === bucket);
        return threads.length === 0 ? null : (
          <GroupedSection key={bucket} title={labels[bucket]}>
            {threads.map(row)}
          </GroupedSection>
        );
      })}
    </ScrollPage>
  );
}

function ThreadMenu(props: {
  readonly thread: EnvironmentThreadShell;
  readonly bucket: StudioThreadBucket;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { thread } = props;
  const settled = thread.settledAt !== null;
  return (
    <View layout={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }}>
      <Icon name="ellipsis" size={15} color={theme.iconMuted} />
      <MenuOverlay
        accessibilityTitle={m(msg`Actions for ${{ title: thread.title }}`)}
        items={[
          ...(props.bucket === "active"
            ? []
            : [
                {
                  id: "settle",
                  title: settled ? m(msg("Reopen thread")) : m(msg("Mark resolved")),
                  group: "",
                  on: false,
                  systemImage: settled ? "arrow.uturn.backward" : "checkmark.circle",
                },
              ]),
          {
            id: "archive",
            title: m(msg("Archive thread")),
            group: "",
            on: false,
            systemImage: "archivebox",
          },
        ]}
        onSelect={(id) => {
          if (id === "archive") void archiveThread(thread);
          else if (settled) void unsettleThread(thread);
          else void settleThread(thread);
        }}
      />
    </View>
  );
}

function ContextPage(props: PageProps) {
  const { studio, canOperate } = props;
  const { environmentId } = studio;
  const ref = { environmentId, projectId: studio.id };
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const linkable = useAtomValue(studioEligibleProjectsAtom).filter(
    (project) => project.environmentId === environmentId,
  );
  const instructionsAtom = projectEnvironment.readFile({
    environmentId,
    input: {
      cwd: studio.workspaceRoot,
      relativePath: STUDIO_INSTRUCTIONS_PATH,
      allowMissing: true,
    },
  });
  const instructionsResult = useAtomValue(instructionsAtom);
  const instructionsFile = AsyncResult.getOrElse(instructionsResult, () => null);
  const savedInstructions = instructionsFile?.contents ?? null;
  /**
   * `opened` is the text the edit started from, which keeps the field mounted while saves land.
   * `base` is the file a save replaces.
   */
  const [edit, setEdit] = useState<{
    readonly opened: string;
    readonly base: Pick<ProjectReadFileResult, "contents" | "exists">;
    readonly draft: string;
  } | null>(null);
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty =
    edit !== null && savedInstructions !== null && edit.draft.trim() !== savedInstructions.trim();
  const linkedProjectIds = studio.linkedProjectIds ?? [];

  const saveInstructions = async () => {
    if (edit === null || !dirty || savingInstructions) return;
    dismissKeyboard();
    setSavingInstructions(true);
    const contents = edit.draft.endsWith("\n") ? edit.draft : `${edit.draft}\n`;
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.writeFile,
      {
        environmentId,
        input: {
          cwd: studio.workspaceRoot,
          relativePath: STUDIO_INSTRUCTIONS_PATH,
          ifRevisions: [fileContentRevision(edit.base.contents, edit.base.exists)],
          contents,
        },
      },
      { reportFailure: false },
    );
    setSavingInstructions(false);
    if (reportStudioResult(result, mNow(msg("Could not save instructions")))) {
      setEdit((current) => current && { ...current, base: { contents, exists: true } });
    }
    appAtomRegistry.refresh(instructionsAtom);
  };

  const rename = async () => {
    const title = (
      await prompt({
        title: mNow(msg("Rename Studio")),
        initialValue: studio.title,
        confirmText: mNow(msg("Save")),
      })
    )?.trim();
    if (title && title !== studio.title) await updateStudio(ref, { title });
  };

  const convertToProject = async () => {
    if (!(await updateStudio(ref, { studioMainThreadId: null }))) return;
    navigation.goBack();
    alert(
      mNow(msg("Converted back to a regular project")),
      mNow(msg("All threads and files were kept.")),
    );
  };

  const deleteStudio = async () => {
    const threads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
    const unloadedThreadCount = readUnloadedThreadCount([studio], threads);
    const removal = planProjectRemoval(
      {
        members: [studio],
        checkouts: [studio],
        groupMemberCount: 1,
        hasOtherMembers: false,
        displayName: studio.title,
        threads,
        unloadedThreadCount,
        snapshotSequence: (id) =>
          shellSnapshotSequence(appAtomRegistry.get(environmentShell.stateValueAtom(id))),
      },
      mNow,
    );
    const count = removal.projectThreads.length + unloadedThreadCount;
    const confirmed = await confirm({
      title: mNow(msg`Delete Studio "${{ title: studio.title }}"?`),
      message: mNow(
        msg`${plural({ count }, { one: part`This removes the Studio and its ${{ count }} thread. Files on disk are kept.`, other: part`This removes the Studio and its ${{ count }} threads. Files on disk are kept.` })}`,
      ),
      confirmText: mNow(msg({ context: "verb, confirms deleting a Studio" })`Delete`),
      destructive: true,
    });
    if (!confirmed) return;
    setDeleting(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.delete,
      {
        environmentId,
        input: { projectId: studio.id, force: true, ...removal.confirmedThreads(studio) },
      },
      { reportFailure: false },
    );
    setDeleting(false);
    // The chat under this sheet went with the Studio.
    if (reportStudioResult(result, mNow(msg("Could not delete Studio")))) navigation.popToTop();
  };

  return (
    <ScrollPage lazy gap={20} paddingTop={12} paddingBottom={32} paddingHorizontal={20}>
      {props.tabs}
      <View key="instructions" layout={{ gap: 10 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.muted} layout={{ paddingLeft: 8 }}>
          {m(msg({ context: "noun, a Studio's standing instructions" })`Instructions`)}
        </Text>
        {instructionsFile === null || savedInstructions === null ? (
          <Note>
            {instructionsResult._tag === "Failure"
              ? m(msg("Could not load instructions."))
              : m(msg("Loading…"))}
          </Note>
        ) : canWrite && !instructionsFile.truncated && instructionsFile.readOnly !== true ? (
          <>
            <View
              layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}
              style={{ background: theme.groupedCard, cornerRadius: 20 }}
            >
              <TextInput
                key={edit?.opened ?? savedInstructions}
                multiline
                layout={{ minHeight: 130 }}
                placeholder={m(msg("What should every thread in this Studio know?"))}
                defaultValue={edit?.draft ?? savedInstructions}
                onTextChanged={({ text }) =>
                  setEdit((current) => ({
                    opened: current?.opened ?? savedInstructions,
                    base: current?.base ?? instructionsFile,
                    draft: text,
                  }))
                }
              />
            </View>
            {dirty ? (
              <Button
                tone="primary"
                fullWidth
                label={savingInstructions ? m(msg("Saving…")) : m(msg("Save instructions"))}
                disabled={savingInstructions}
                onPress={() => void saveInstructions()}
              />
            ) : null}
          </>
        ) : (
          <Note>{savedInstructions.trim() || m(msg("No instructions yet"))}</Note>
        )}
      </View>
      {linkable.length === 0 ? null : (
        <GroupedSection key="projects" title={m(msg("Linked projects"))}>
          {linkable.map((project) => (
            <ToggleRow
              key={project.id}
              title={project.title}
              description={project.workspaceRoot}
              value={linkedProjectIds.includes(project.id)}
              disabled={!canOperate}
              onChange={(linked) =>
                void updateStudio(ref, {
                  linkedProjectIds: linked
                    ? [...linkedProjectIds, project.id]
                    : linkedProjectIds.filter((id) => id !== project.id),
                })
              }
            />
          ))}
        </GroupedSection>
      )}
      <StudioNotes
        key="files"
        studio={studio}
        directory={STUDIO_FILES_DIR}
        title={m(msg("Files & notes"))}
        addLabel={m(msg("New note"))}
        canWrite={canWrite}
      />
      <StudioNotes
        key="memory"
        studio={studio}
        directory={STUDIO_MEMORY_DIR}
        title={m(msg({ context: "noun, notes an agent keeps" })`Memory`)}
        addLabel={m(msg("New memory"))}
        canWrite={canWrite}
      />
      {canOperate ? (
        <GroupedSection
          key="manage"
          title={m(msg({ context: "noun, a workspace run by one main chat" })`Studio`)}
        >
          <GroupedRow
            icon="pencil"
            title={m(msg({ context: "verb" })`Rename`)}
            onPress={() => void rename()}
          />
          <GroupedRow
            icon="arrow.uturn.backward"
            title={m(msg("Convert to project"))}
            onPress={() => void convertToProject()}
          />
          <GroupedRow
            icon="archivebox"
            title={studio.archivedAt == null ? m(msg("Archive Studio")) : m(msg("Restore Studio"))}
            onPress={() => void updateStudio(ref, { archived: studio.archivedAt == null })}
          />
          <GroupedRow
            icon="trash"
            title={deleting ? m(msg("Deleting…")) : m(msg("Delete Studio"))}
            tint={theme.danger}
            disabled={deleting}
            onPress={() => void deleteStudio()}
          />
        </GroupedSection>
      ) : null}
    </ScrollPage>
  );
}

const NO_ENTRIES: ReadonlyArray<ProjectEntry> = [];

const directoryAtom = (studio: EnvironmentProject, directoryPath: string) =>
  projectEnvironment.listEntries({
    environmentId: studio.environmentId,
    input: { cwd: studio.workspaceRoot, directoryPath },
  });

/** One of the Studio's folders; a file opens in the file viewer and a folder in place. */
function StudioNotes(props: {
  readonly studio: EnvironmentProject;
  readonly directory: typeof STUDIO_FILES_DIR | typeof STUDIO_MEMORY_DIR;
  readonly title: string;
  readonly addLabel: string;
  readonly canWrite: boolean;
}) {
  const { studio, directory } = props;
  const { environmentId } = studio;
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const holdsFiles = directory === STUDIO_FILES_DIR;
  const entriesAtom = directoryAtom(studio, directory);
  const listed = AsyncResult.getOrElse(useAtomValue(entriesAtom), () => null)?.entries;
  const root = AsyncResult.getOrElse(useAtomValue(directoryAtom(studio, "")), () => null)?.entries;
  const entries = [
    ...studioDirectoryEntries(listed ?? NO_ENTRIES),
    ...(holdsFiles ? studioRootDocuments(root ?? NO_ENTRIES) : NO_ENTRIES),
  ];
  const [uploading, setUploading] = useState(false);

  const open = (path: string) => {
    const threadId = studio.studioMainThreadId;
    if (threadId == null) return;
    navigation.replace("ThreadFile", { environmentId, threadId, path });
  };
  const write = (input: StudioFileWrite) =>
    runAtomCommand(
      appAtomRegistry,
      projectEnvironment.writeFile,
      { environmentId, input: { cwd: studio.workspaceRoot, ...input } },
      { reportFailure: false },
    );
  const add = async () => {
    const name = await prompt({
      title: props.addLabel,
      placeholder: mNow(msg({ context: "placeholder, a new note's name" })`Name`),
      initialValue: "",
      confirmText: mNow(msg({ context: "verb, makes a new file" })`Create`),
    });
    const note = await createStudioNote({ directory, name: name ?? "", write });
    if (note === null) return;
    if (!note.exists && !reportStudioResult(note.result, mNow(msg("Could not create file")))) {
      return;
    }
    appAtomRegistry.refresh(entriesAtom);
    open(note.relativePath);
  };
  const upload = async () => {
    setUploading(true);
    const opened = await pickStudioFiles(async (files, unreadable) => {
      const { added, problems } = await addStudioFiles({ files, write, resolve: mNow });
      if (added.length > 0) appAtomRegistry.refresh(entriesAtom);
      const all = [
        ...unreadable.map((name) => mNow(msg`Could not read '${{ name }}'.`)),
        ...problems,
      ];
      if (all.length > 0) alert(mNow(msg("Some files were not added")), all.join("\n"));
    }).then(
      () => true,
      () => false,
    );
    setUploading(false);
    if (!opened)
      alert(mNow(msg("Could not add files")), mNow(msg("Could not open the file picker.")));
  };

  if (entries.length === 0 && !props.canWrite) return null;
  return (
    <GroupedSection title={props.title}>
      <EntryRows studio={studio} entries={entries} onOpenFile={open} />
      {props.canWrite && holdsFiles ? (
        <GroupedRow
          icon="square.and.arrow.up"
          title={uploading ? m(msg("Uploading…")) : m(msg("Upload files"))}
          disabled={uploading}
          onPress={() => void upload()}
        />
      ) : null}
      {props.canWrite ? (
        <GroupedRow icon="plus" title={props.addLabel} onPress={() => void add()} />
      ) : null}
    </GroupedSection>
  );
}

interface EntryRowsProps {
  readonly studio: EnvironmentProject;
  readonly onOpenFile: (path: string) => void;
}

function EntryRows(props: EntryRowsProps & { readonly entries: ReadonlyArray<ProjectEntry> }) {
  const { entries, ...rows } = props;
  return entries.map((entry) =>
    entry.kind === "directory" ? (
      <FolderRow key={entry.path} {...rows} path={entry.path} />
    ) : (
      <GroupedRow
        key={entry.path}
        icon={fileIconName(entry.path)}
        title={studioEntryName(entry.path)}
        chevron
        onPress={() => props.onOpenFile(entry.path)}
      />
    ),
  );
}

function FolderRow(props: EntryRowsProps & { readonly path: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <GroupedRow
        icon="folder"
        title={studioEntryName(props.path)}
        accessory={
          <Icon name={open ? "chevron.down" : "chevron.right"} size={16} color={theme.chevron} />
        }
        onPress={() => setOpen((value) => !value)}
      />
      {open ? <FolderContents {...props} /> : null}
    </View>
  );
}

/** Reads the folder once it is open. */
function FolderContents(props: EntryRowsProps & { readonly path: string }) {
  const m = useMessages();
  const { path, ...rows } = props;
  const result = useAtomValue(directoryAtom(props.studio, path));
  const listed = AsyncResult.getOrElse(result, () => null)?.entries;
  const entries = studioDirectoryEntries(listed ?? NO_ENTRIES);
  return (
    <View layout={{ paddingLeft: 20 }}>
      {entries.length > 0 ? (
        <EntryRows {...rows} entries={entries} />
      ) : (
        <GroupedRow
          disabled
          title={
            listed !== undefined
              ? m(msg("Empty folder"))
              : result._tag === "Failure"
                ? m(msg("Could not open this folder."))
                : m(msg("Loading…"))
          }
        />
      )}
    </View>
  );
}
