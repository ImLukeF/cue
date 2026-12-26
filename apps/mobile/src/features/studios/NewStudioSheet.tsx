import { useNavigation } from "@react-navigation/native";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SheetPane } from "../../components/ui/SheetPane";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { cn } from "../../lib/cn";
import { useProjects, useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { resolveStudioModelSelection, studioCandidateProjects } from "./studioData";

const NAME_MAX_LENGTH = 200;
const INSTRUCTIONS_MAX_LENGTH = 20_000;

function FieldLabel({ children }: { readonly children: string }) {
  return (
    <AppText className="px-1 text-xs font-t3-medium text-foreground-muted">{children}</AppText>
  );
}

export function NewStudioSheet() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const { environments } = useWorkspaceState();
  const createStudio = useAtomCommand(projectEnvironment.createStudio, { reportFailure: false });
  const convertToStudio = useAtomCommand(projectEnvironment.convertToStudio, {
    reportFailure: false,
  });

  const [mode, setMode] = useState<"create" | "move">("create");
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState<EnvironmentId | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [linkedIds, setLinkedIds] = useState<ReadonlyArray<ProjectId>>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"create" | ProjectId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<TextInputInstance>(null);

  const connected = environments.filter(
    (environment) => environment.connectionState === "connected",
  );
  const environmentId =
    connected.find((environment) => environment.environmentId === chosenEnvironmentId)
      ?.environmentId ??
    connected[0]?.environmentId ??
    null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const config = environmentId === null ? undefined : serverConfigs.get(environmentId);
  const modelSelection = resolveStudioModelSelection(config, null);

  const candidates = studioCandidateProjects(projects, serverConfigs);
  const linkable = candidates.filter((project) => project.environmentId === environmentId);
  const linkedProjectIds = linkedIds.filter((id) => linkable.some((project) => project.id === id));
  const normalizedQuery = query.trim().toLowerCase();
  const movable = candidates.filter(
    (project) =>
      connected.some((environment) => environment.environmentId === project.environmentId) &&
      (project.title.toLowerCase().includes(normalizedQuery) ||
        project.workspaceRoot.toLowerCase().includes(normalizedQuery)),
  );
  const environmentLabel = (id: EnvironmentId) =>
    connected.find((environment) => environment.environmentId === id)?.environmentLabel;

  const blocked =
    environmentId === null
      ? gt`Connect an environment before creating a Studio.`
      : config === undefined
        ? null
        : operateDenied
          ? gt`This connection cannot create Studios.`
          : modelSelection === null
            ? gt`Enable a provider in Settings before creating a Studio.`
            : null;
  const trimmedName = name.trim();
  const canCreate =
    busy === null && canOperate && modelSelection !== null && trimmedName.length > 0;

  const openStudio = (studioEnvironmentId: EnvironmentId, mainThreadId: ThreadId) => {
    if (!navigation.isFocused()) return;
    // Selecting the thread replaces every page above Home, this sheet included.
    selectDetail({
      name: "Thread",
      params: { environmentId: studioEnvironmentId, threadId: mainThreadId },
    });
  };

  const create = async () => {
    if (!canCreate || environmentId === null || modelSelection === null) return;
    setBusy("create");
    setError(null);
    const trimmedInstructions = instructions.trim();
    const result = await createStudio({
      environmentId,
      input: {
        name: trimmedName,
        modelSelection,
        ...(trimmedInstructions.length > 0 ? { instructions: trimmedInstructions } : {}),
        ...(linkedProjectIds.length > 0 ? { linkedProjectIds } : {}),
      },
    });
    setBusy(null);
    if (result._tag === "Success") openStudio(environmentId, result.value.mainThreadId);
    else if (!isAtomCommandInterrupted(result)) setError(atomCommandFailureMessage(result, m));
  };

  const move = async (project: EnvironmentProject) => {
    if (busy !== null) return;
    const projectModel = resolveStudioModelSelection(
      serverConfigs.get(project.environmentId),
      project.id,
    );
    if (projectModel === null) {
      setError(gt`Enable a provider in Settings before creating a Studio.`);
      return;
    }
    setBusy(project.id);
    setError(null);
    const result = await convertToStudio({
      environmentId: project.environmentId,
      input: { projectId: project.id, modelSelection: projectModel },
    });
    setBusy(null);
    if (result._tag === "Success") openStudio(project.environmentId, result.value.mainThreadId);
    else if (!isAtomCommandInterrupted(result)) setError(atomCommandFailureMessage(result, m));
  };

  return (
    <SheetPane>
      <SheetHeader
        title={gt`New Studio`}
        onCancel={() => navigation.goBack()}
        dismissDisabled={busy !== null}
        confirm={
          mode === "create"
            ? {
                label: gt({ context: "button, creates a new Studio" })`Create`,
                onPress: () => void create(),
                disabled: !canCreate,
                loading: busy === "create",
              }
            : undefined
        }
      />
      <ScreenContent avoidsKeyboard>
        <SheetScrollView
          className="flex-1"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-5 px-5 pt-4"
        >
          <SegmentedControl
            options={[
              { value: "create", label: gt`New Studio` },
              { value: "move", label: gt`Move project` },
            ]}
            selected={mode}
            onSelect={(next) => {
              setMode(next);
              setError(null);
            }}
          />
          {error !== null ? <ErrorBanner message={error} /> : null}
          {mode === "create" ? (
            <>
              {blocked !== null ? <ErrorBanner message={blocked} /> : null}
              <View className="gap-2">
                <FieldLabel>{gt({ context: "form field" })`Name`}</FieldLabel>
                <AppTextInput
                  accessibilityLabel={gt`Studio name`}
                  placeholder={gt`Product launch`}
                  maxLength={NAME_MAX_LENGTH}
                  returnKeyType="done"
                  value={name}
                  onChangeText={setName}
                />
              </View>
              <View className="gap-2">
                <FieldLabel>{gt`Instructions (optional)`}</FieldLabel>
                <AppTextInput
                  accessibilityLabel={gt`Studio instructions`}
                  placeholder={gt`Goals and rules every thread should follow`}
                  className="min-h-28"
                  multiline
                  textAlignVertical="top"
                  maxLength={INSTRUCTIONS_MAX_LENGTH}
                  value={instructions}
                  onChangeText={setInstructions}
                />
              </View>
              {connected.length > 1 ? (
                <View className="gap-2">
                  <FieldLabel>{gt`Environment`}</FieldLabel>
                  <View className="flex-row flex-wrap gap-2">
                    {connected.map((environment) => (
                      <Chip
                        key={environment.environmentId}
                        label={environment.environmentLabel}
                        selected={environment.environmentId === environmentId}
                        disabled={busy !== null}
                        onPress={() => setChosenEnvironmentId(environment.environmentId)}
                      />
                    ))}
                  </View>
                </View>
              ) : null}
              {linkable.length > 0 ? (
                <View className="gap-2">
                  <FieldLabel>{gt`Linked projects`}</FieldLabel>
                  <View className="flex-row flex-wrap gap-2">
                    {linkable.map((project) => {
                      const selected = linkedProjectIds.includes(project.id);
                      return (
                        <Chip
                          key={project.id}
                          label={project.title}
                          selected={selected}
                          icon={selected ? "checkmark" : "plus"}
                          disabled={busy !== null}
                          onPress={() =>
                            setLinkedIds(
                              selected
                                ? linkedProjectIds.filter((id) => id !== project.id)
                                : [...linkedProjectIds, project.id],
                            )
                          }
                        />
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <View className="flex-row">
                <SearchField
                  autoFocus={false}
                  inputRef={searchRef}
                  accessibilityLabel={gt`Search projects`}
                  clearAccessibilityLabel={gt`Clear search`}
                  placeholder={gt`Search projects`}
                  value={query}
                  onChangeText={setQuery}
                />
              </View>
              {movable.length === 0 ? (
                <AppText className="py-6 text-center text-sm text-foreground-muted">
                  {normalizedQuery.length > 0 ? (
                    <T>No projects found</T>
                  ) : (
                    <T>No projects to move</T>
                  )}
                </AppText>
              ) : (
                <ListSection footer={gt`Threads and files stay with the project.`}>
                  {movable.map((project, index) => (
                    <RowPressable
                      key={`${project.environmentId}:${project.id}`}
                      accessibilityRole="button"
                      disabled={busy !== null}
                      onPress={() => void move(project)}
                      className={cn(
                        "min-h-14 flex-row items-center gap-3 px-4 py-2.5 active:bg-subtle",
                        index > 0 && "border-t border-border-subtle",
                        busy !== null && busy !== project.id && "opacity-45",
                      )}
                    >
                      <ProjectFavicon
                        environmentId={project.environmentId}
                        projectTitle={project.title}
                        workspaceRoot={project.workspaceRoot}
                        faviconPath={project.faviconPath}
                        projectIcon={project.projectIcon}
                        size={24}
                      />
                      <View className="min-w-0 flex-1">
                        <AppText numberOfLines={1} className="text-base font-t3-medium">
                          {project.title}
                        </AppText>
                        <AppText
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          className="text-xs text-foreground-muted"
                        >
                          {connected.length > 1
                            ? environmentLabel(project.environmentId)
                            : project.workspaceRoot}
                        </AppText>
                      </View>
                      {busy === project.id ? (
                        <AppActivityIndicator colorClassName="accent-icon" />
                      ) : null}
                    </RowPressable>
                  ))}
                </ListSection>
              )}
            </>
          )}
        </SheetScrollView>
      </ScreenContent>
    </SheetPane>
  );
}
