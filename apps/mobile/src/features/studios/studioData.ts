import { useAtomValue } from "@effect/atom-react";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import { isStudioChildThread, sortStudioThreads } from "@t3tools/client-runtime/studio-threads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import type { ServerConfig } from "@t3tools/contracts/server";

import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
} from "../../lib/modelOptions";
import { environmentThreadShells } from "../../state/threads";

export const STUDIO_INSTRUCTIONS_PATH = "INSTRUCTIONS.md";
export const STUDIO_FILES_DIR = "files";
export const STUDIO_MEMORY_DIR = "memory";

const studioThreadShellsAtom = quietThreadShellList(
  environmentThreadShells.visibleThreadShellsAtom,
);

/** Visible threads, without a new list for every streamed token. */
export function useStudioThreadShells(): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(studioThreadShellsAtom);
}

export function threadLastVisitedAt(thread: EnvironmentThreadShell) {
  return thread.lastVisitedAt;
}

/** The Studio's threads besides its main chat, those that need the user first. */
export function studioChildThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  studio: EnvironmentProject,
): ReadonlyArray<EnvironmentThreadShell> {
  const scope = {
    environmentId: studio.environmentId,
    projectId: studio.id,
    mainThreadId: studio.studioMainThreadId ?? null,
  };
  return sortStudioThreads(
    threads.filter((thread) => isStudioChildThread(thread, scope)),
    threadLastVisitedAt,
  );
}

/** The coding project a thread runs in, when that is not the Studio itself. */
export function linkedThreadProjectTitle(
  thread: EnvironmentThreadShell,
  studioId: ProjectId,
  projects: ReadonlyArray<EnvironmentProject>,
): string | null {
  if (thread.projectId === studioId) return null;
  return (
    projects.find(
      (project) =>
        project.environmentId === thread.environmentId && project.id === thread.projectId,
    )?.title ?? null
  );
}

/** Coding projects a Studio can link to or be made from, by title. */
export function studioCandidateProjects(
  projects: ReadonlyArray<EnvironmentProject>,
  serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>,
): ReadonlyArray<EnvironmentProject> {
  return projects
    .filter(
      (project) =>
        project.archivedAt == null &&
        !isStudioProject(project) &&
        !isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .sort((left, right) => left.title.localeCompare(right.title));
}

export function resolveStudioModelSelection(
  config: ServerConfig | null | undefined,
  projectId: ProjectId | null,
): ModelSelection | null {
  return resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection: resolveDefaultableModelSelection(
      config,
      config?.settings.defaultModelSelection ?? null,
      projectId,
    ),
    stickySelection: null,
    modelOptions: buildModelOptions(config, null, undefined, projectId),
  });
}
