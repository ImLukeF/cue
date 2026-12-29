import { addStudioFiles, studioFileSizeProblem } from "@t3tools/client-runtime/studio-files";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const showProblem = (title: string) =>
  toastManager.add(stackedThreadToast({ type: "error", title }));

/** Copies any kind of file into a Studio, with a toast for each one it could not add. */
export function useStudioUpload() {
  const m = useMessages();
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });

  /** The files small enough to upload. */
  const acceptFiles = (files: Iterable<File>): ReadonlyArray<File> =>
    Array.from(files).filter((file) => {
      const problem = studioFileSizeProblem(file, m);
      if (problem !== null) showProblem(problem);
      return problem === null;
    });

  /** Paths of the files that were added. */
  const uploadFiles = async (
    studio: { readonly environmentId: EnvironmentId; readonly workspaceRoot: string },
    files: ReadonlyArray<File>,
  ): Promise<ReadonlyArray<string>> => {
    const { added, problems } = await addStudioFiles({
      files: files.map((file) => ({
        name: file.name,
        size: file.size,
        readBase64: () => readBase64(file),
      })),
      write: (input) =>
        writeFile({
          environmentId: studio.environmentId,
          input: { cwd: studio.workspaceRoot, ...input },
        }),
      resolve: m,
    });
    problems.forEach(showProblem);
    return added;
  };

  return { acceptFiles, uploadFiles };
}
