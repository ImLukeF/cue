import { type ProjectEntry, ProjectWriteFileError } from "@t3tools/contracts/project";
import * as Schema from "effect/Schema";
import { type M, msg } from "gt-i18n";

import {
  atomCommandFailureMessage,
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "./state/runtime.ts";

export const STUDIO_INSTRUCTIONS_PATH = "INSTRUCTIONS.md";
export const STUDIO_FILES_DIR = "files";
export const STUDIO_MEMORY_DIR = "memory";
/** Base64 in one socket message, so a larger file would hold up everything else on it. */
const MAX_FILE_BYTES = 20_000_000;

const MAX_NAME_ATTEMPTS = 50;
const ROOT_DOCUMENT = /\.(md|mdx|txt)$/i;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const isVisible = (entry: ProjectEntry) => !baseName(entry.path).startsWith(".");

/** A Studio folder as it is listed: folders first, hidden files left out. */
export function studioDirectoryEntries(
  entries: ReadonlyArray<ProjectEntry>,
): ReadonlyArray<ProjectEntry> {
  // `filter` makes a fresh array; Hermes lacks `toSorted`.
  return entries
    .filter(isVisible)
    .sort((left, right) =>
      left.kind === right.kind
        ? baseName(left.path).localeCompare(baseName(right.path), undefined, { numeric: true })
        : left.kind === "directory"
          ? -1
          : 1,
    );
}

/** Notes kept beside the Studio's own folders, as an agent may write them. */
export function studioRootDocuments(
  entries: ReadonlyArray<ProjectEntry>,
): ReadonlyArray<ProjectEntry> {
  return studioDirectoryEntries(entries).filter(
    (entry) =>
      entry.kind === "file" &&
      entry.path !== STUDIO_INSTRUCTIONS_PATH &&
      ROOT_DOCUMENT.test(entry.path),
  );
}

export const studioEntryName = baseName;

const safeFileName = (name: string) => name.trim().replace(/[/\\]+/g, "-");

/** A name without folders, ending in `.md` unless it has another extension; empty when blank. */
function noteFileName(rawName: string): string {
  const name = safeFileName(rawName);
  return name === "" || /\.[a-z0-9]{1,8}$/i.test(name) ? name : `${name}.md`;
}

function numberedName(name: string, copy: number): string {
  if (copy === 1) return name;
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? `${name} ${copy}` : `${name.slice(0, dot)} ${copy}${name.slice(dot)}`;
}

export interface StudioFileWrite {
  readonly relativePath: string;
  readonly contents: string;
  readonly encoding?: "base64";
  readonly ifRevisions: ReadonlyArray<string>;
}

type WriteStudioFile<A, E> = (file: StudioFileWrite) => Promise<AtomCommandResult<A, E>>;

const isWriteFileError = Schema.is(ProjectWriteFileError);

function isNameTaken(result: AtomCommandResult<unknown, unknown>): boolean {
  if (result._tag === "Success") return false;
  const error = squashAtomCommandFailure(result);
  return isWriteFileError(error) && error.failure === "changed_on_disk";
}

const ONLY_WHEN_MISSING = { ifRevisions: ["missing"] } as const;

/** Writes a file, numbering its name when another file already has it. */
async function writeNewFile<A, E>(
  name: string,
  base64: string,
  write: WriteStudioFile<A, E>,
): Promise<{ readonly relativePath: string; readonly result: AtomCommandResult<A, E> }> {
  for (let copy = 1; ; copy += 1) {
    const relativePath = `${STUDIO_FILES_DIR}/${numberedName(name, copy)}`;
    const result = await write({
      relativePath,
      contents: base64,
      encoding: "base64",
      ...ONLY_WHEN_MISSING,
    });
    if (!isNameTaken(result) || copy === MAX_NAME_ATTEMPTS) return { relativePath, result };
  }
}

/** Why a file cannot go into a Studio, or null when its size is fine. */
export function studioFileSizeProblem(
  file: { readonly name: string; readonly size: number },
  resolve: M,
): string | null {
  return file.size > MAX_FILE_BYTES ? resolve(msg`'${{ name: file.name }}' is over 20 MB.`) : null;
}

export interface StudioUpload {
  readonly name: string;
  readonly size: number;
  readonly readBase64: () => Promise<string>;
}

/** Copies files of any kind into the Studio: the paths added, and a sentence per file that was not. */
export async function addStudioFiles<A, E>(input: {
  readonly files: ReadonlyArray<StudioUpload>;
  readonly write: WriteStudioFile<A, E>;
  readonly resolve: M;
}): Promise<{ readonly added: ReadonlyArray<string>; readonly problems: ReadonlyArray<string> }> {
  const { resolve } = input;
  const added: Array<string> = [];
  const problems: Array<string> = [];
  for (const file of input.files) {
    const sizeProblem = studioFileSizeProblem(file, resolve);
    if (sizeProblem !== null) {
      problems.push(sizeProblem);
      continue;
    }
    const base64 = await file.readBase64().catch(() => null);
    if (base64 === null) {
      problems.push(resolve(msg`Could not read '${{ name: file.name }}'.`));
      continue;
    }
    const name = safeFileName(file.name) || "file";
    const { relativePath, result } = await writeNewFile(name, base64, input.write);
    if (result._tag === "Success") {
      added.push(relativePath);
    } else if (!isAtomCommandInterrupted(result)) {
      const reason = atomCommandFailureMessage(result, resolve);
      problems.push(resolve(msg`Could not add '${{ name: file.name }}': ${{ reason }}`));
    }
  }
  return { added, problems };
}

/** Creates a note, or reports the one that already has its name as `exists`. Null when blank. */
export async function createStudioNote<A, E>(input: {
  readonly directory: typeof STUDIO_FILES_DIR | typeof STUDIO_MEMORY_DIR;
  readonly name: string;
  readonly write: WriteStudioFile<A, E>;
}): Promise<{
  readonly relativePath: string;
  readonly exists: boolean;
  readonly result: AtomCommandResult<A, E>;
} | null> {
  const fileName = noteFileName(input.name);
  if (fileName === "") return null;
  const relativePath = `${input.directory}/${fileName}`;
  const result = await input.write({
    relativePath,
    contents: /\.md$/i.test(fileName) ? `# ${fileName.replace(/\.md$/i, "")}\n\n` : "",
    ...ONLY_WHEN_MISSING,
  });
  return { relativePath, exists: isNameTaken(result), result };
}
