import {
  parseScopedProjectKey,
  parseScopedThreadKey,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  isNonStudioProject,
  isStudioChildThread,
  resolveStudioSummaryKinds,
  sortStudioThreads,
  type StudioSummaryKinds,
} from "@t3tools/client-runtime/studio-threads";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { isStudioProject } from "@t3tools/contracts/orchestrationProject";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";

import { m } from "../../i18n/messages.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentServerConfigsAtom } from "../../state/threadList.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { alert } from "../../ui/uikit.ts";

export const STUDIO_INSTRUCTIONS_PATH = "INSTRUCTIONS.md";
export const STUDIO_FILES_DIR = "files";
export const STUDIO_MEMORY_DIR = "memory";

export const threadLastVisitedAt = (thread: EnvironmentThreadShell) => thread.lastVisitedAt;

export interface StudioThreads {
  readonly main: EnvironmentThreadShell | null;
  /** Every thread the main chat runs, most urgent first. */
  readonly children: ReadonlyArray<EnvironmentThreadShell>;
}

const NO_STUDIO_THREADS: StudioThreads = { main: null, children: [] };

function studioThreads(
  project: EnvironmentProject,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): StudioThreads {
  const mainThreadId = project.studioMainThreadId ?? null;
  const studio = { environmentId: project.environmentId, projectId: project.id, mainThreadId };
  return {
    main:
      threads.find(
        (thread) => thread.environmentId === project.environmentId && thread.id === mainThreadId,
      ) ?? null,
    children: sortStudioThreads(
      threads.filter((thread) => thread.archivedAt === null && isStudioChildThread(thread, studio)),
      threadLastVisitedAt,
    ),
  };
}

const sameStudioThreads = (left: StudioThreads, right: StudioThreads) =>
  left.main === right.main &&
  left.children.length === right.children.length &&
  left.children.every((thread, index) => thread === right.children[index]);

const studioThreadsFamily = Atom.family((key: string) => {
  const ref = parseScopedProjectKey(key);
  return Atom.make((get): StudioThreads => {
    const project = ref === null ? null : get(environmentProjects.projectAtom(ref));
    if (project === null || !isStudioProject(project)) return NO_STUDIO_THREADS;
    return studioThreads(project, get(environmentThreadShells.quietThreadShellsAtom));
  }).pipe(Atom.withEquality(sameStudioThreads), Atom.withLabel(`nitro:studio-threads:${key}`));
});

export const studioThreadsAtom = (ref: ScopedProjectRef) =>
  studioThreadsFamily(scopedProjectKey(ref));

export function studioSummary(threads: StudioThreads): StudioSummaryKinds {
  return resolveStudioSummaryKinds(
    threads.main === null ? threads.children : [threads.main, ...threads.children],
    threadLastVisitedAt,
  );
}

const NO_SUMMARY_ATOM = Atom.make<StudioSummaryKinds | null>(null).pipe(
  Atom.withLabel("nitro:studio-summary:none"),
);

const studioSummaryFamily = Atom.family((key: string) => {
  const threadsAtom = studioThreadsFamily(key);
  return Atom.make((get): StudioSummaryKinds | null => studioSummary(get(threadsAtom))).pipe(
    Atom.withEquality(
      (left: StudioSummaryKinds | null, right: StudioSummaryKinds | null) =>
        left?.topKind === right?.topKind &&
        left?.needsYouCount === right?.needsYouCount &&
        left?.activeCount === right?.activeCount &&
        left?.failedCount === right?.failedCount &&
        left?.completedCount === right?.completedCount,
    ),
    Atom.withLabel(`nitro:studio-summary:${key}`),
  );
});

/** What a Studio's pill shows; null without a Studio. */
export const studioSummaryAtom = (ref: ScopedProjectRef | null) =>
  ref === null ? NO_SUMMARY_ATOM : studioSummaryFamily(scopedProjectKey(ref));

export interface ThreadStudio {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly mainThreadId: ThreadId;
  readonly title: string;
  readonly isMainChat: boolean;
}

const threadStudioFamily = Atom.family((key: string) => {
  const ref = parseScopedThreadKey(key);
  return Atom.make((get): ThreadStudio | null => {
    if (ref === null) return null;
    const describe = (project: EnvironmentProject, mainThreadId: ThreadId): ThreadStudio => ({
      environmentId: project.environmentId,
      projectId: project.id,
      mainThreadId,
      title: project.title,
      isMainChat: mainThreadId === ref.threadId,
    });
    const studios = get(environmentProjects.projectsAtom).filter(
      (project) => project.environmentId === ref.environmentId && isStudioProject(project),
    );
    if (studios.length === 0) return null;
    const own = studios.find((project) => project.studioMainThreadId === ref.threadId);
    if (own !== undefined) return describe(own, ref.threadId);
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    if (shell === null) return null;
    for (const project of studios) {
      const mainThreadId = project.studioMainThreadId ?? null;
      if (
        mainThreadId !== null &&
        project.archivedAt == null &&
        isStudioChildThread(shell, {
          environmentId: project.environmentId,
          projectId: project.id,
          mainThreadId,
        })
      ) {
        return describe(project, mainThreadId);
      }
    }
    return null;
  }).pipe(
    Atom.withEquality(
      (left: ThreadStudio | null, right: ThreadStudio | null) =>
        left?.projectId === right?.projectId &&
        left?.mainThreadId === right?.mainThreadId &&
        left?.title === right?.title,
    ),
    Atom.withLabel(`nitro:thread-studio:${key}`),
  );
});

/** The Studio a thread belongs to, as its main chat or as one of the threads it runs. */
export const threadStudioAtom = (ref: ScopedThreadRef) => threadStudioFamily(scopedThreadKey(ref));

/** Coding projects a Studio can link or be made from. */
export const studioEligibleProjectsAtom = Atom.make((get) => {
  const configs = get(environmentServerConfigsAtom);
  return get(environmentProjects.projectsAtom)
    .filter(
      (project) =>
        project.archivedAt == null &&
        isNonStudioProject(project) &&
        !isScratchProject(project, configs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .toSorted((left, right) => left.title.localeCompare(right.title));
}).pipe(Atom.withLabel("nitro:studio-eligible-projects"));

/** Alerts with `title` when `result` failed; returns whether it succeeded. */
export function reportStudioResult(
  result: AtomCommandResult<unknown, unknown>,
  title: string,
): boolean {
  if (result._tag === "Success") return true;
  if (!isAtomCommandInterrupted(result)) {
    alert(
      title,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
    );
  }
  return false;
}

export async function updateStudio(
  ref: ScopedProjectRef,
  patch: {
    readonly title?: string;
    readonly archived?: boolean;
    readonly linkedProjectIds?: ReadonlyArray<ProjectId>;
    readonly studioMainThreadId?: null;
  },
): Promise<boolean> {
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.update,
    { environmentId: ref.environmentId, input: { projectId: ref.projectId, ...patch } },
    { reportFailure: false },
  );
  return reportStudioResult(result, m(msg("Could not update Studio")));
}
