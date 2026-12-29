import { ProjectWriteFileError } from "@t3tools/contracts/project";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-i18n";

import type { AtomCommandResult } from "./state/runtime.ts";
import {
  addStudioFiles,
  createStudioNote,
  studioDirectoryEntries,
  type StudioFileWrite,
} from "./studioFiles.ts";

/** A Studio folder that refuses to replace a file, as the server does for `missing`. */
function folder(...taken: ReadonlyArray<string>) {
  const files = new Map(taken.map((path) => [path, "kept"]));
  const write = async (
    file: StudioFileWrite,
  ): Promise<AtomCommandResult<null, ProjectWriteFileError>> => {
    expect(file.ifRevisions).toEqual(["missing"]);
    if (files.has(file.relativePath)) {
      return AsyncResult.failure(
        Cause.fail(
          new ProjectWriteFileError({
            cwd: "/studio",
            relativePath: file.relativePath,
            failure: "changed_on_disk",
          }),
        ),
      );
    }
    files.set(file.relativePath, file.contents);
    return AsyncResult.success(null);
  };
  return { files, write };
}

describe("studio files", () => {
  it("numbers an upload whose name is taken, and says which files it left out", async () => {
    const { files, write } = folder("files/plan.v1.pdf", "files/plan.v1 2.pdf");
    const upload = (name: string, size = 4) => ({
      name,
      size,
      readBase64: async () => {
        if (name === "gone.txt") throw new Error("gone");
        return "JVBERg==";
      },
    });
    const { added, problems } = await addStudioFiles({
      files: [upload("plan.v1.pdf"), upload("film.mov", 20_000_001), upload("gone.txt")],
      write,
      resolve: mSource,
    });
    expect(added).toEqual(["files/plan.v1 3.pdf"]);
    expect(files.get("files/plan.v1.pdf")).toBe("kept");
    expect(problems).toEqual(["'film.mov' is over 20 MB.", "Could not read 'gone.txt'."]);
  });

  it("reports an existing note instead of emptying it", async () => {
    const { files, write } = folder("memory/launch.md");
    const note = await createStudioNote({ directory: "memory", name: "launch", write });
    expect(note).toMatchObject({ relativePath: "memory/launch.md", exists: true });
    expect(files.get("memory/launch.md")).toBe("kept");
  });

  it("lists folders before files and hides dotfiles", () => {
    expect(
      studioDirectoryEntries([
        { path: "files/START HERE.md", kind: "file" },
        { path: "files/.DS_Store", kind: "file" },
        { path: "files/The Quote", kind: "directory" },
      ]).map((entry) => entry.path),
    ).toEqual(["files/The Quote", "files/START HERE.md"]);
  });
});
