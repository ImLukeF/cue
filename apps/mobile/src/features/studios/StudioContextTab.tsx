import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  addStudioFiles,
  createStudioNote,
  STUDIO_FILES_DIR,
  STUDIO_INSTRUCTIONS_PATH,
  STUDIO_MEMORY_DIR,
  studioDirectoryEntries,
  studioEntryName,
  studioRootDocuments,
  type StudioFileWrite,
} from "@t3tools/client-runtime/studio-files";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectEntry, ProjectReadFileResult } from "@t3tools/contracts/project";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProjects, useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { pickStudioFiles } from "./pickStudioFiles";
import { studioCandidateProjects } from "./studioData";
import { StudioIcon } from "./StudioIcon";
import { StudioOverflowMenu } from "./StudioOverflowMenu";
import { useStudioActions } from "./useStudioActions";

const NO_ENTRIES: ReadonlyArray<ProjectEntry> = [];

function useStudioDirectory(studio: EnvironmentProject, directoryPath: string) {
  return useEnvironmentQuery(
    projectEnvironment.listEntries({
      environmentId: studio.environmentId,
      input: { cwd: studio.workspaceRoot, directoryPath },
    }),
  );
}

function AddButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-9 flex-row items-center gap-1 px-2 active:opacity-70"
    >
      <SymbolView name="plus" size={11} tintColorClassName="accent-primary-text" />
      <AppText className="text-xs font-t3-medium text-primary-text">{props.label}</AppText>
    </Pressable>
  );
}

interface EntryRowsProps {
  readonly studio: EnvironmentProject;
  readonly icon: AppSymbolName;
  readonly depth: number;
  readonly onOpenFile: (relativePath: string) => void;
}

function EntryRow(props: {
  readonly icon: AppSymbolName;
  readonly path: string;
  readonly depth: number;
  readonly first: boolean;
  readonly expanded?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      onPress={props.onPress}
      style={{ paddingLeft: 16 + props.depth * 20 }}
      className={cn(
        "min-h-12 flex-row items-center gap-3 py-2 pr-4 active:bg-subtle",
        !props.first && "border-t border-border-subtle",
      )}
    >
      <SymbolView
        name={props.icon}
        size={16}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <AppText numberOfLines={1} ellipsizeMode="middle" className="min-w-0 flex-1 text-sm">
        {studioEntryName(props.path)}
      </AppText>
      <SymbolView
        name={props.expanded === true ? "chevron.down" : "chevron.right"}
        size={12}
        tintColorClassName="accent-chevron"
        type="monochrome"
      />
    </RowPressable>
  );
}

function EntryRows(props: EntryRowsProps & { readonly entries: ReadonlyArray<ProjectEntry> }) {
  const { entries, ...rows } = props;
  return entries.map((entry, index) => {
    const first = props.depth === 0 && index === 0;
    return entry.kind === "directory" ? (
      <FolderRow key={entry.path} {...rows} path={entry.path} first={first} />
    ) : (
      <EntryRow
        key={entry.path}
        icon={props.icon}
        path={entry.path}
        depth={props.depth}
        first={first}
        onPress={() => props.onOpenFile(entry.path)}
      />
    );
  });
}

/** Opens in place, and reads the folder when it does. */
function FolderRow(props: EntryRowsProps & { readonly path: string; readonly first: boolean }) {
  const { first, path, ...rows } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <EntryRow
        icon="folder"
        path={path}
        depth={props.depth}
        first={first}
        expanded={open}
        onPress={() => setOpen((value) => !value)}
      />
      {open ? <FolderContents {...rows} depth={props.depth + 1} path={path} /> : null}
    </>
  );
}

function FolderContents(props: EntryRowsProps & { readonly path: string }) {
  const { path, ...rows } = props;
  const { data, error } = useStudioDirectory(props.studio, path);
  const entries = studioDirectoryEntries(data?.entries ?? NO_ENTRIES);
  if (entries.length > 0) return <EntryRows {...rows} entries={entries} />;
  return (
    <AppText
      style={{ paddingLeft: 16 + props.depth * 20 }}
      className="py-3 pr-4 text-sm text-foreground-muted"
    >
      {data !== null ? (
        <T>Empty folder</T>
      ) : error !== null ? (
        <T>Could not open this folder.</T>
      ) : (
        <T>Loading…</T>
      )}
    </AppText>
  );
}

function FileSection(props: {
  readonly studio: EnvironmentProject;
  readonly title: string;
  readonly icon: AppSymbolName;
  readonly entries: ReadonlyArray<ProjectEntry>;
  readonly empty: string;
  readonly trailing: ReactNode;
  readonly onOpenFile: (relativePath: string) => void;
}) {
  return (
    <ListSection title={props.title} trailing={props.trailing}>
      {props.entries.length === 0 ? (
        <AppText className="px-4 py-3.5 text-sm text-foreground-muted">{props.empty}</AppText>
      ) : (
        <EntryRows
          studio={props.studio}
          icon={props.icon}
          depth={0}
          entries={props.entries}
          onOpenFile={props.onOpenFile}
        />
      )}
    </ListSection>
  );
}

export function StudioContextTab(props: {
  readonly studio: EnvironmentProject;
  /** The inspector's tab switch, which scrolls with the page. */
  readonly header: ReactNode;
  readonly onOpenFile: (relativePath: string) => void;
  readonly onDeletedStudio: () => void;
}) {
  const gt = useGT();
  const { studio } = props;
  const insets = useSafeAreaInsets();
  const canOperate = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  const canWrite = useAtomValue(projectEnvironment.writeFile.permissionAtom(studio.environmentId));

  return (
    <NativeScrollView
      nestedScrollEnabled
      className="flex-1"
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        gap: 24,
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 16) + 8,
      }}
    >
      {props.header}
      <StudioHeading
        studio={studio}
        canOperate={canOperate}
        onDeletedStudio={props.onDeletedStudio}
      />
      <InstructionsSection studio={studio} canWrite={canWrite} />
      <LinkedProjectsSection studio={studio} canOperate={canOperate} />
      <StudioFiles studio={studio} canWrite={canWrite} onOpenFile={props.onOpenFile} />
      {studio.archivedAt != null ? (
        <AppText className="text-center text-xs text-foreground-muted">
          {gt`This Studio is archived.`}
        </AppText>
      ) : null}
    </NativeScrollView>
  );
}

function StudioHeading(props: {
  readonly studio: EnvironmentProject;
  readonly canOperate: boolean;
  readonly onDeletedStudio: () => void;
}) {
  const gt = useGT();
  const { studio } = props;
  const { renameStudio, setStudioArchived, convertToProject, deleteStudio } = useStudioActions();
  const archived = studio.archivedAt != null;
  return (
    <View className="flex-row items-center gap-3">
      <StudioIcon studio={studio} />
      <AppText
        accessibilityRole="header"
        numberOfLines={2}
        className="min-w-0 flex-1 text-lg font-t3-bold"
      >
        {studio.title}
      </AppText>
      {props.canOperate ? (
        <StudioOverflowMenu
          accessibilityLabel={gt`Studio options`}
          actions={[
            { id: "rename", title: gt({ context: "button" })`Rename`, image: "pencil" },
            { id: "convert", title: gt`Convert to project`, image: "folder" },
            archived
              ? { id: "restore", title: gt`Restore Studio`, image: "tray.and.arrow.up" }
              : { id: "archive", title: gt`Archive Studio`, image: "archivebox" },
            {
              id: "delete",
              title: gt`Delete Studio`,
              image: "trash",
              attributes: { destructive: true },
            },
          ]}
          onSelect={(action) => {
            if (action === "rename") renameStudio(studio);
            if (action === "convert") convertToProject(studio);
            if (action === "restore") setStudioArchived(studio, false);
            if (action === "archive") setStudioArchived(studio, true);
            if (action === "delete") deleteStudio(studio, props.onDeletedStudio);
          }}
        />
      ) : null}
    </View>
  );
}

function InstructionsSection(props: {
  readonly studio: EnvironmentProject;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, workspaceRoot: cwd } = props.studio;
  const query = useEnvironmentQuery(
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: STUDIO_INSTRUCTIONS_PATH, allowMissing: true },
    }),
  );
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  /** `base` is the file the edit started from. */
  const [draft, setDraft] = useState<{
    readonly text: string;
    readonly base: ProjectReadFileResult;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const loaded = query.data?.contents ?? "";
  const value = draft?.text ?? loaded;
  const dirty = draft !== null && draft.text.trim() !== loaded.trim();
  // Saving replaces the whole file, so one that did not load in full stays read-only.
  const editable = props.canWrite && query.data !== null && !query.data.truncated;

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    const result = await writeFile({
      environmentId,
      input: {
        cwd,
        relativePath: STUDIO_INSTRUCTIONS_PATH,
        ifRevisions: [fileContentRevision(draft.base.contents, draft.base.exists)],
        contents: value.length === 0 || value.endsWith("\n") ? value : `${value}\n`,
      },
    });
    setSaving(false);
    query.refresh();
    if (result._tag === "Success") {
      setDraft(null);
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not save instructions`, atomCommandFailureMessage(result, m));
    }
  };

  return (
    <View className="gap-2">
      <View className="min-h-9 flex-row items-center justify-between px-2">
        <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
          <T>Instructions</T>
        </AppText>
        {dirty ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            disabled={saving}
            onPress={() => setDraft(null)}
            className="active:opacity-70"
          >
            <AppText className="text-xs font-t3-medium text-foreground-muted">
              <T>Discard</T>
            </AppText>
          </Pressable>
        ) : null}
      </View>
      <AppTextInput
        accessibilityLabel={gt`Studio instructions`}
        placeholder={gt`Goals and rules every thread should follow`}
        className="max-h-72 min-h-28 text-sm"
        multiline
        scrollEnabled
        textAlignVertical="top"
        editable={editable && !saving}
        value={value}
        onChangeText={(text) => {
          const base = draft?.base ?? query.data;
          if (base !== null) setDraft({ text, base });
        }}
      />
      {query.error !== null ? (
        <AppText className="px-2 text-xs text-danger-foreground">{query.error}</AppText>
      ) : null}
      {dirty ? (
        <Button
          size="compact"
          tone="primary"
          label={gt`Save`}
          accessibilityLabel={gt`Save instructions`}
          loading={saving}
          disabled={!editable}
          onPress={() => void save()}
        />
      ) : null}
    </View>
  );
}

function LinkedProjectsSection(props: {
  readonly studio: EnvironmentProject;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const { studio } = props;
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const { setLinkedProjects } = useStudioActions();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const linkedIds = studio.linkedProjectIds ?? [];
  const linkable = studioCandidateProjects(projects, serverConfigs).filter(
    (project) => project.environmentId === studio.environmentId,
  );
  const linked = projects.filter(
    (project) => project.environmentId === studio.environmentId && linkedIds.includes(project.id),
  );
  const toggle = async (projectId: ProjectId) => {
    if (saving) return;
    setSaving(true);
    await setLinkedProjects(
      studio,
      linkedIds.includes(projectId)
        ? linkedIds.filter((id) => id !== projectId)
        : [...linkedIds, projectId],
    );
    setSaving(false);
  };

  return (
    <View className="gap-2">
      <View className="min-h-9 flex-row items-center justify-between pl-2">
        <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
          <T>Linked projects</T>
        </AppText>
        {props.canOperate && linkable.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: editing }}
            hitSlop={8}
            onPress={() => setEditing((open) => !open)}
            className="min-h-9 justify-center px-2 active:opacity-70"
          >
            <AppText className="text-xs font-t3-medium text-primary-text">
              {editing ? <T>Done</T> : <T>Edit</T>}
            </AppText>
          </Pressable>
        ) : null}
      </View>
      {editing ? (
        <View>
          {linkable.map((project, index) => (
            <SelectionRow
              key={project.id}
              role="checkbox"
              title={project.title}
              leading={
                <ProjectFavicon
                  environmentId={project.environmentId}
                  projectTitle={project.title}
                  workspaceRoot={project.workspaceRoot}
                  faviconPath={project.faviconPath}
                  projectIcon={project.projectIcon}
                  size={20}
                />
              }
              selected={linkedIds.includes(project.id)}
              disabled={saving}
              isFirst={index === 0}
              isLast={index === linkable.length - 1}
              onPress={() => void toggle(project.id)}
            />
          ))}
        </View>
      ) : linked.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {linked.map((project) => (
            <Chip key={project.id} icon="folder" label={project.title} />
          ))}
        </View>
      ) : (
        <AppText className="px-2 text-sm text-foreground-muted">
          {gt`Link a project so Studio threads can work in it.`}
        </AppText>
      )}
    </View>
  );
}

function StudioFiles(props: {
  readonly studio: EnvironmentProject;
  readonly canWrite: boolean;
  readonly onOpenFile: (relativePath: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { studio } = props;
  const root = useStudioDirectory(studio, "");
  const files = useStudioDirectory(studio, STUDIO_FILES_DIR);
  const memory = useStudioDirectory(studio, STUDIO_MEMORY_DIR);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [uploading, setUploading] = useState(false);
  const write = (input: StudioFileWrite) =>
    writeFile({
      environmentId: studio.environmentId,
      input: { cwd: studio.workspaceRoot, ...input },
    });

  const create = async (
    directory: typeof STUDIO_FILES_DIR | typeof STUDIO_MEMORY_DIR,
    name: string,
  ) => {
    const note = await createStudioNote({ directory, name, write });
    if (note === null) return;
    if (note.result._tag === "Success" || note.exists) {
      (directory === STUDIO_FILES_DIR ? files : memory).refresh();
      props.onOpenFile(note.relativePath);
    } else if (!isAtomCommandInterrupted(note.result)) {
      Dialog.alert(gt`Could not create file`, atomCommandFailureMessage(note.result, m));
    }
  };

  const upload = async () => {
    setUploading(true);
    const opened = await pickStudioFiles(async (picked) => {
      const { added, problems } = await addStudioFiles({ files: picked, write, resolve: m });
      if (added.length > 0) files.refresh();
      if (problems.length > 0) Dialog.alert(gt`Some files were not added`, problems.join("\n"));
    }).then(
      () => true,
      () => false,
    );
    setUploading(false);
    if (!opened) Dialog.alert(gt`Could not add files`, gt`Could not open the file picker.`);
  };

  return (
    <>
      <FileSection
        studio={studio}
        title={gt`Files & notes`}
        icon="doc.text"
        entries={[
          ...studioDirectoryEntries(files.data?.entries ?? NO_ENTRIES),
          ...studioRootDocuments(root.data?.entries ?? NO_ENTRIES),
        ]}
        empty={gt`No files yet`}
        trailing={
          props.canWrite ? (
            <View className="flex-row">
              <AddButton
                label={
                  uploading
                    ? gt`Uploading…`
                    : gt({ context: "button, adds files from this device" })`Upload`
                }
                disabled={uploading}
                onPress={() => void upload()}
              />
              <AddButton
                label={gt`New note`}
                onPress={() =>
                  void Dialog.prompt({
                    title: gt`New note`,
                    placeholder: "launch-checklist.md",
                    initialValue: "",
                    confirmText: gt({ context: "button, creates a file" })`Create`,
                    onConfirm: (name) => void create(STUDIO_FILES_DIR, name),
                  })
                }
              />
            </View>
          ) : null
        }
        onOpenFile={props.onOpenFile}
      />
      <FileSection
        studio={studio}
        title={gt`Memory`}
        icon="brain"
        entries={studioDirectoryEntries(memory.data?.entries ?? NO_ENTRIES)}
        empty={gt`No memory files yet`}
        trailing={
          props.canWrite ? (
            <AddButton
              label={gt`New memory`}
              onPress={() =>
                void Dialog.prompt({
                  title: gt`New memory`,
                  placeholder: "preferences.md",
                  initialValue: "",
                  confirmText: gt({ context: "button, creates a file" })`Create`,
                  onConfirm: (name) => void create(STUDIO_MEMORY_DIR, name),
                })
              }
            />
          ) : null
        }
        onOpenFile={props.onOpenFile}
      />
    </>
  );
}
