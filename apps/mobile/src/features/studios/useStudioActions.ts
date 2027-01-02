import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import {
  shellSnapshotSequence,
  type EnvironmentProject,
} from "@t3tools/client-runtime/state/shell";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { projectEnvironment } from "../../state/projects";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** What a user can do to a whole Studio. Failures show their own dialog. */
export function useStudioActions() {
  const gt = useGT();
  const m = useMessages();
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });

  const update = async (
    studio: EnvironmentProject,
    change: Omit<Parameters<typeof updateProject>[0]["input"], "projectId">,
    failureTitle: string,
  ) => {
    const result = await updateProject({
      environmentId: studio.environmentId,
      input: { projectId: studio.id, ...change },
    });
    if (result._tag === "Success") return;
    if (!isAtomCommandInterrupted(result))
      Dialog.alert(failureTitle, atomCommandFailureMessage(result, m));
  };

  return {
    renameStudio: (studio: EnvironmentProject) =>
      void Dialog.prompt({
        title: gt`Rename Studio`,
        initialValue: studio.title,
        confirmText: gt`Save`,
        onConfirm: (value) => {
          const title = value.trim();
          if (title.length === 0 || title === studio.title) return;
          void update(studio, { title }, gt`Could not rename Studio`);
        },
      }),
    setStudioArchived: (studio: EnvironmentProject, archived: boolean) =>
      void update(
        studio,
        { archived },
        archived ? gt`Could not archive Studio` : gt`Could not restore Studio`,
      ),
    setLinkedProjects: (studio: EnvironmentProject, linkedProjectIds: ReadonlyArray<ProjectId>) =>
      update(studio, { linkedProjectIds }, gt`Could not update linked projects`),
    convertToProject: (studio: EnvironmentProject) =>
      void Dialog.confirm({
        title: gt`Convert "${{ title: studio.title }}" to a project?`,
        message: gt`It moves out of Studios. All threads and files are kept.`,
        confirmText: gt`Convert`,
        onConfirm: () =>
          void update(
            studio,
            { studioMainThreadId: null },
            gt`Could not convert Studio to a project`,
          ),
      }),
    deleteStudio: (studio: EnvironmentProject, onDeleted?: () => void) => {
      const threads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
      const unloadedThreadCount = readUnloadedThreadCount([studio], threads);
      const plan = planProjectRemoval(
        {
          members: [studio],
          checkouts: [studio],
          groupMemberCount: 1,
          hasOtherMembers: false,
          displayName: studio.title,
          threads,
          unloadedThreadCount,
          snapshotSequence: (environmentId) =>
            shellSnapshotSequence(
              appAtomRegistry.get(environmentShell.stateValueAtom(environmentId)),
            ),
        },
        m,
      );
      const count =
        unloadedThreadCount +
        threads.filter(
          (thread) =>
            thread.environmentId === studio.environmentId && thread.projectId === studio.id,
        ).length;
      void Dialog.confirm({
        title: gt`Delete Studio "${{ title: studio.title }}"?`,
        message: gt`${plural(
          { count },
          {
            one: part`This removes the Studio and its ${{ count }} thread from Cue. Files on disk are kept.`,
            other: part`This removes the Studio and its ${{ count }} threads from Cue. Files on disk are kept.`,
          },
        )}`,
        confirmText: gt`Delete Studio`,
        destructive: true,
        onConfirm: () =>
          void (async () => {
            const result = await deleteProject({
              environmentId: studio.environmentId,
              // A Studio always holds its main chat, and the server refuses to
              // delete a project with threads unless forced.
              input: { projectId: studio.id, force: true, ...plan.confirmedThreads(studio) },
            });
            if (result._tag === "Success") onDeleted?.();
            else if (!isAtomCommandInterrupted(result))
              Dialog.alert(gt`Could not delete Studio`, atomCommandFailureMessage(result, m));
          })(),
      });
    },
  };
}
