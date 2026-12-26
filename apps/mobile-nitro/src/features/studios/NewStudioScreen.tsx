import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { StudioCreateResult } from "@t3tools/contracts/project";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { defaultNewThreadModel } from "../../state/newChat.ts";
import { projectEnvironment, waitForProject } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { ProjectFavicon } from "../../ui/ProjectFavicon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";
import { newChatTargetsAtom } from "../newChat/newChatContext.ts";
import { Note } from "../settings/controls.tsx";
import { StudioFilterChips } from "./StudioSignalPill.tsx";
import { reportStudioResult, studioEligibleProjectsAtom } from "./studioState.ts";

const MAX_NAME_LENGTH = 200;

/** Creates a Studio, or turns a coding project into one, then opens its main chat. */
export function NewStudioScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const targets = useAtomValue(newChatTargetsAtom).filter((target) => target.connected);
  const eligible = useAtomValue(studioEligibleProjectsAtom);
  const [mode, setMode] = useState<"create" | "move">("create");
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState<EnvironmentId | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [linkedProjectIds, setLinkedProjectIds] = useState<ReadonlyArray<ProjectId>>([]);
  /** The project being moved, or "create" while the new Studio is made. */
  const [pending, setPending] = useState<ProjectId | "create" | null>(null);

  const environmentId =
    (targets.find((target) => target.environmentId === chosenEnvironmentId) ?? targets[0])
      ?.environmentId ?? null;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const modelSelection = defaultNewThreadModel(config, null, null);
  const projects = eligible.filter((project) => project.environmentId === environmentId);
  const ready = environmentId !== null && canOperate && modelSelection !== null && pending === null;
  const trimmedName = name.trim();

  const openMainChat = async (
    target: EnvironmentId,
    created: StudioCreateResult,
    title: string,
  ) => {
    await waitForProject({ environmentId: target, projectId: created.projectId });
    if (!navigation.isFocused()) return;
    // Replacing the sheet opens the chat on the stack below it, not inside the sheet.
    navigation.replace("Thread", {
      environmentId: target,
      threadId: created.mainThreadId,
      title,
      subtitle: title,
    });
  };
  const create = async () => {
    if (!ready || trimmedName === "") return;
    dismissKeyboard();
    setPending("create");
    const trimmedInstructions = instructions.trim();
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.createStudio,
      {
        environmentId,
        input: {
          name: trimmedName,
          modelSelection,
          ...(trimmedInstructions === "" ? {} : { instructions: trimmedInstructions }),
          ...(linkedProjectIds.length === 0 ? {} : { linkedProjectIds }),
        },
      },
      { reportFailure: false },
    );
    if (result._tag === "Success") await openMainChat(environmentId, result.value, trimmedName);
    else reportStudioResult(result, mNow(msg("Could not create Studio")));
    setPending(null);
  };
  const move = async (project: EnvironmentProject) => {
    if (!ready) return;
    setPending(project.id);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.convertToStudio,
      { environmentId, input: { projectId: project.id, modelSelection } },
      { reportFailure: false },
    );
    if (result._tag === "Success") await openMainChat(environmentId, result.value, project.title);
    else reportStudioResult(result, mNow(msg("Could not move project to a Studio")));
    setPending(null);
  };
  const toggleLinked = (projectId: ProjectId) =>
    setLinkedProjectIds((current) =>
      current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [...current, projectId],
    );

  const blocked =
    environmentId === null
      ? m(msg("Connect an environment to create a Studio."))
      : config !== null && modelSelection === null
        ? m(msg("Enable a provider in Settings before creating a Studio."))
        : null;
  const fieldStyle = { background: theme.groupedCard, cornerRadius: 20 };

  return (
    <ScrollPage lazy gap={16} paddingTop={16} paddingBottom={32} paddingHorizontal={20}>
      <SegmentedControl
        key="mode"
        options={[
          { value: "create", label: m(msg({ context: "create a new Studio" })`New`) },
          { value: "move", label: m(msg("Move project")) },
        ]}
        selected={mode}
        onSelect={setMode}
      />
      {targets.length < 2 || environmentId === null ? null : (
        <StudioFilterChips<EnvironmentId>
          key="environment"
          options={targets.map((target) => ({
            value: target.environmentId,
            label: target.label,
          }))}
          selected={environmentId}
          onSelect={(next) => {
            setChosenEnvironmentId(next);
            setLinkedProjectIds([]);
          }}
        />
      )}
      {blocked === null ? null : <Note key="blocked">{blocked}</Note>}
      {mode === "create" ? (
        <>
          <View key="name" layout={{ paddingLeft: 16, paddingRight: 16 }} style={fieldStyle}>
            <TextInput
              layout={{ height: 50 }}
              placeholder={m(msg("Studio name"))}
              defaultValue={name}
              onTextChanged={({ text }) => setName(text.slice(0, MAX_NAME_LENGTH))}
            />
          </View>
          <View
            key="instructions"
            layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}
            style={fieldStyle}
          >
            <TextInput
              multiline
              layout={{ minHeight: 110 }}
              placeholder={m(msg("Instructions (optional)"))}
              defaultValue={instructions}
              onTextChanged={({ text }) => setInstructions(text)}
            />
          </View>
          {projects.length === 0 ? null : (
            <View key="projects" layout={{ gap: 10 }}>
              <Text fontSize={14} fontWeight="medium" color={theme.muted}>
                {m(msg("Link projects"))}
              </Text>
              <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {projects.map((project) => {
                  const linked = linkedProjectIds.includes(project.id);
                  return (
                    <Pressable
                      key={project.id}
                      onPress={() => toggleLinked(project.id)}
                      layout={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 7,
                        maxWidth: "100%",
                        height: 36,
                        paddingLeft: 10,
                        paddingRight: 12,
                      }}
                      style={{
                        background: linked ? theme.foreground : theme.groupedCard,
                        cornerRadius: 18,
                      }}
                    >
                      <ProjectFavicon
                        environmentId={project.environmentId}
                        projectTitle={project.title}
                        workspaceRoot={project.workspaceRoot}
                        faviconPath={project.faviconPath}
                        projectIcon={project.projectIcon}
                        size={16}
                      />
                      <Text
                        fontSize={14}
                        fontWeight="medium"
                        color={linked ? theme.screen : theme.foreground}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        layout={{ flexShrink: 1 }}
                      >
                        {project.title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          <Button
            key="create"
            fullWidth
            tone="primary"
            label={pending === "create" ? m(msg("Creating…")) : m(msg("Create Studio"))}
            disabled={!ready || trimmedName === ""}
            onPress={() => void create()}
          />
        </>
      ) : (
        <>
          <Note key="move-note">
            {m(
              msg(
                "Its chats, files, and settings come with it, plus a main chat to run parallel work.",
              ),
            )}
          </Note>
          {projects.length === 0 ? (
            environmentId === null ? null : (
              <Note key="move-empty">{m(msg("No projects to move."))}</Note>
            )
          ) : (
            <GroupedSection key="move-projects">
              {projects.map((project) => (
                <GroupedRow
                  key={project.id}
                  icon="folder"
                  title={project.title}
                  subtitle={project.workspaceRoot}
                  disabled={!ready}
                  {...(pending === project.id
                    ? { detail: m(msg({ context: "progress, moving a project" })`Moving…`) }
                    : { chevron: true })}
                  onPress={() => void move(project)}
                />
              ))}
            </GroupedSection>
          )}
        </>
      )}
    </ScrollPage>
  );
}
