import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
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
import {
  STUDIO_FILES_DIR,
  STUDIO_INSTRUCTIONS_PATH,
  STUDIO_MEMORY_DIR,
  studioCandidateProjects,
} from "./studioData";
import { StudioIcon } from "./StudioIcon";
import { StudioOverflowMenu } from "./StudioOverflowMenu";
import { useStudioActions } from "./useStudioActions";

const ROOT_DOCUMENT = /\.(md|mdx|txt)$/i;

/** A file name without folders, ending in `.md` unless it names another type. */
function noteFileName(value: string): string {
  const name = value.trim().replace(/[/\\]+/g, "-");
  if (name.length === 0) return "";
  return /\.[a-z0-9]{1,8}$/i.test(name) ? name : `${name}.md`;
}

function useStudioDirectory(studio: EnvironmentProject, directoryPath: string) {
  const query = useEnvironmentQuery(
    projectEnvironment.listEntries({
      environmentId: studio.environmentId,
      input: { cwd: studio.workspaceRoot, directoryPath },
    }),
  );
  return {
    files: query.data?.entries.filter((entry) => entry.kind === "file") ?? [],
    refresh: query.refresh,
  };
}

function AddButton(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      onPress={props.onPress}
      className="min-h-9 flex-row items-center gap-1 px-2 active:opacity-70"
    >
      <SymbolView name="plus" size={11} tintColorClassName="accent-primary-text" />
      <AppText className="text-xs font-t3-medium text-primary-text">{props.label}</AppText>
    </Pressable>
  );
}

function FileSection(props: {
  readonly title: string;
  readonly icon: AppSymbolName;
  readonly paths: ReadonlyArray<string>;
  readonly empty: string;
  readonly trailing: ReactNode;
  readonly onOpenFile: (relativePath: string) => void;
}) {
  return (
    <ListSection title={props.title} trailing={props.trailing}>
      {props.paths.length === 0 ? (
        <AppText className="px-4 py-3.5 text-sm text-foreground-muted">{props.empty}</AppText>
      ) : (
        props.paths.map((path, index) => (
          <RowPressable
            key={path}
            accessibilityRole="button"
            onPress={() => props.onOpenFile(path)}
            className={cn(
              "min-h-12 flex-row items-center gap-3 px-4 py-2 active:bg-subtle",
              index > 0 && "border-t border-border-subtle",
            )}
          >
            <SymbolView
              name={props.icon}
              size={16}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <AppText numberOfLines={1} ellipsizeMode="middle" className="min-w-0 flex-1 text-sm">
              {path.split("/").at(-1)}
            </AppText>
            <SymbolView
              name="chevron.right"
              size={12}
              tintColorClassName="accent-chevron"
              type="monochrome"
            />
          </RowPressable>
        ))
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
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loaded = query.data?.contents ?? "";
  const value = draft ?? loaded;
  const dirty = draft !== null && draft.trim() !== loaded.trim();
  // Saving replaces the whole file, so one that did not load in full stays read-only.
  const editable = props.canWrite && query.data !== null && !query.data.truncated;

  const save = async () => {
    setSaving(true);
    const result = await writeFile({
      environmentId,
      input: {
        cwd,
        relativePath: STUDIO_INSTRUCTIONS_PATH,
        contents: value.length === 0 || value.endsWith("\n") ? value : `${value}\n`,
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      setDraft(null);
      query.refresh();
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
        onChangeText={setDraft}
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
  const notes = useStudioDirectory(studio, STUDIO_FILES_DIR);
  const memory = useStudioDirectory(studio, STUDIO_MEMORY_DIR);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });

  const create = async (
    directoryPath: string,
    directory: ReturnType<typeof useStudioDirectory>,
    rawName: string,
  ) => {
    const fileName = noteFileName(rawName);
    if (fileName.length === 0) return;
    const relativePath = `${directoryPath}/${fileName}`;
    const existing = directory.files.find(
      (entry) => entry.path.toLowerCase() === relativePath.toLowerCase(),
    );
    // Writing would empty the file that already has this name.
    if (existing) {
      props.onOpenFile(existing.path);
      return;
    }
    const result = await writeFile({
      environmentId: studio.environmentId,
      input: {
        cwd: studio.workspaceRoot,
        relativePath,
        contents: /\.md$/i.test(fileName) ? `# ${fileName.replace(/\.md$/i, "")}\n\n` : "",
      },
    });
    if (result._tag === "Success") {
      directory.refresh();
      props.onOpenFile(relativePath);
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not create file`, atomCommandFailureMessage(result, m));
    }
  };

  return (
    <>
      <FileSection
        title={gt`Files & notes`}
        icon="doc.text"
        paths={[
          ...notes.files.map((entry) => entry.path),
          ...root.files
            .map((entry) => entry.path)
            .filter((path) => path !== STUDIO_INSTRUCTIONS_PATH && ROOT_DOCUMENT.test(path)),
        ]}
        empty={gt`No files yet`}
        trailing={
          props.canWrite ? (
            <AddButton
              label={gt`New note`}
              onPress={() =>
                void Dialog.prompt({
                  title: gt`New note`,
                  placeholder: "launch-checklist.md",
                  initialValue: "",
                  confirmText: gt({ context: "button, creates a file" })`Create`,
                  onConfirm: (name) => void create(STUDIO_FILES_DIR, notes, name),
                })
              }
            />
          ) : null
        }
        onOpenFile={props.onOpenFile}
      />
      <FileSection
        title={gt`Memory`}
        icon="brain"
        paths={memory.files.map((entry) => entry.path)}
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
                  onConfirm: (name) => void create(STUDIO_MEMORY_DIR, memory, name),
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
