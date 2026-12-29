import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  StudioConvertProjectInput,
  StudioCreateInput,
  StudioCreateResult,
} from "@t3tools/contracts/project";
import { newProjectFolderName } from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { scratchFolderRoot } from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";

const MAX_STUDIO_FOLDER_ATTEMPTS = 100;
const MAX_STUDIO_INSTRUCTIONS_CHARS = 12_000;
const MAX_STUDIO_MEMORY_CHARS = 8_000;
const MAX_STUDIO_LISTED_FILES = 50;
export const STUDIO_INSTRUCTIONS_FILE = "INSTRUCTIONS.md";
export const STUDIO_FILES_DIR = "files";
export const STUDIO_MEMORY_DIR = "memory";

export interface StudioMemoryEntry {
  readonly name: string;
  readonly content: string;
}

export interface StudioTurnLinkedProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

export interface StudioTurnTrackedFolder {
  readonly name: string;
  readonly path: string;
}

export interface StudioTurnThreadSummary {
  readonly id: ThreadId;
  readonly title: string;
  readonly status: "needs-you" | "active" | "idle" | "resolved";
  readonly projectTitle?: string;
}

export interface StudioTurnContextInput {
  readonly studioTitle: string;
  readonly studioWorkspaceRoot?: string;
  readonly isMainChat: boolean;
  readonly instructions: string;
  readonly memoryFiles?: ReadonlyArray<StudioMemoryEntry>;
  /** Memory files past the size limit, named so the agent can read them itself. */
  readonly unloadedMemoryFiles?: ReadonlyArray<string>;
  /** Names in the files folder. A folder's name ends in `/`. */
  readonly contextFiles?: ReadonlyArray<string>;
  readonly linkedProjects?: ReadonlyArray<StudioTurnLinkedProject>;
  readonly trackedFolders?: ReadonlyArray<StudioTurnTrackedFolder>;
  readonly threads?: ReadonlyArray<StudioTurnThreadSummary>;
}

const modifiedMillis = (info: FileSystem.File.Info): number =>
  Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() });

const listNames = (names: ReadonlyArray<string>, directory: string): string => {
  const omitted = names.length - MAX_STUDIO_LISTED_FILES;
  return [
    ...names.slice(0, MAX_STUDIO_LISTED_FILES).map((name) => `- \`${directory}/${name}\``),
    ...(omitted > 0 ? [`- and ${omitted} more. List the folder to see them.`] : []),
  ].join("\n");
};

export const readStudioTurnContextFiles = Effect.fn("StudioService.readStudioTurnContextFiles")(
  function* (fileSystem: FileSystem.FileSystem, path: Path.Path, workspaceRoot: string) {
    const instructions = yield* fileSystem
      .readFileString(path.join(workspaceRoot, STUDIO_INSTRUCTIONS_FILE))
      .pipe(Effect.orElseSucceed(() => ""));

    const listVisible = Effect.fnUntraced(function* (directory: string) {
      const names = yield* fileSystem
        .readDirectory(directory)
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
      return yield* Effect.forEach(
        names.filter((name) => !name.startsWith(".")).toSorted(),
        (name) =>
          fileSystem.stat(path.join(directory, name)).pipe(
            Effect.map((info) => [{ name, info }]),
            Effect.orElseSucceed(() => []),
          ),
        { concurrency: 8 },
      ).pipe(Effect.map((entries) => entries.flat()));
    });

    const memoryDir = path.join(workspaceRoot, STUDIO_MEMORY_DIR);
    const memoryEntries = (yield* listVisible(memoryDir)).filter(
      ({ name, info }) => info.type === "File" && /\.(md|markdown|txt)$/i.test(name),
    );
    const loaded = new Map<string, string>();
    const unloaded = new Set<string>();
    let remainingMemoryChars = MAX_STUDIO_MEMORY_CHARS;
    // Newest first, so what was learned last is what every thread starts with.
    for (const { name, info } of memoryEntries.toSorted(
      (left, right) => modifiedMillis(right.info) - modifiedMillis(left.info),
    )) {
      // UTF-8 uses at most three bytes for each UTF-16 code unit.
      const content =
        Number(info.size) > remainingMemoryChars * 3
          ? null
          : (yield* fileSystem
              .readFileString(path.join(memoryDir, name))
              .pipe(Effect.orElseSucceed(() => ""))).trim();
      if (content === "") continue;
      if (content === null || content.length > remainingMemoryChars) {
        unloaded.add(name);
        continue;
      }
      remainingMemoryChars -= content.length;
      loaded.set(name, content);
    }
    const memoryFiles = memoryEntries.flatMap(({ name }): ReadonlyArray<StudioMemoryEntry> => {
      const content = loaded.get(name);
      return content === undefined ? [] : [{ name, content }];
    });
    const unloadedMemoryFiles = memoryEntries
      .map(({ name }) => name)
      .filter((name) => unloaded.has(name));

    const contextFiles = (yield* listVisible(path.join(workspaceRoot, STUDIO_FILES_DIR))).map(
      ({ name, info }) => (info.type === "Directory" ? `${name}/` : name),
    );

    return { instructions, memoryFiles, unloadedMemoryFiles, contextFiles } as const;
  },
);

export const studioFolderRoot = (baseDir: string, path: Path.Path) =>
  path.resolve(baseDir, "studios");

export function buildStudioTurnInstructions(input: StudioTurnContextInput): string {
  const parts: string[] = [];
  const filesLocation =
    input.studioWorkspaceRoot !== undefined
      ? `${input.studioWorkspaceRoot}/${STUDIO_FILES_DIR}/`
      : `${STUDIO_FILES_DIR}/`;
  const memoryLocation =
    input.studioWorkspaceRoot !== undefined
      ? `${input.studioWorkspaceRoot}/${STUDIO_MEMORY_DIR}/`
      : `${STUDIO_MEMORY_DIR}/`;

  const instructionsLocation =
    input.studioWorkspaceRoot !== undefined
      ? `${input.studioWorkspaceRoot}/${STUDIO_INSTRUCTIONS_FILE}`
      : STUDIO_INSTRUCTIONS_FILE;

  if (input.isMainChat) {
    parts.push(
      `## Cue Studio: ${input.studioTitle}

You are the main coordinator chat for this Studio. The user talks to you, and threads do the work. In this Studio these rules replace any general advice to do small jobs yourself, to avoid subagents, or to use a native subagent tool.

- Answer here: quick questions, a look-up that takes a minute, and wording changes to something you wrote in this chat.
- New job (research, writing, building, fixing, checking, planning): start a thread with \`delegate_task\` and a short plain \`title\` that names the job. Unrelated jobs in one message each get their own thread. Start without asking, unless the request is unclear.
- Follow-up on a job: send it to that job's thread with \`t3_thread_send\`, also when the thread is resolved. Find it under "Studio threads" below, or an older one with \`t3_thread_search\`. Never start a second thread for the same job.
- A thread does not see this chat. Give it the goal, the facts and files it needs, and what the user already decided or ruled out. Anything the user must approve still needs their yes here.
- For code in a linked project below, pass \`target: { projectId: "<id>" }\` with \`isolation: "worktree"\`.
- After you start or message a thread, say in one line which thread has the job, with its \`link\`, and end your turn. Do not wait or poll. You are woken when it finishes or has a question.
- When a thread finishes, tell the user the outcome in a sentence or two, with any decision they need to make.
- Record durable preferences and decisions in \`${memoryLocation}\`, one short file per subject. Update the file that covers it rather than adding another.
- Save deliverables in \`${filesLocation}\`, so they appear in the Context tab.`,
    );
  } else {
    parts.push(
      `## Cue Studio: ${input.studioTitle}\n\n` +
        `This thread belongs to the Studio "${input.studioTitle}". Follow the Studio instructions and memory below. ` +
        `Save shared deliverables in \`${filesLocation}\` and record durable learnings or decisions in \`${memoryLocation}\` when appropriate.`,
    );
  }

  const trimmed = input.instructions.trim();
  if (trimmed.length > 0) {
    const body =
      trimmed.length > MAX_STUDIO_INSTRUCTIONS_CHARS
        ? `${trimmed.slice(0, MAX_STUDIO_INSTRUCTIONS_CHARS)}\n\n[Cut here. Read the rest in \`${instructionsLocation}\`.]`
        : trimmed;
    parts.push(`### Studio instructions\n\n${body}`);
  }

  const memoryFiles = input.memoryFiles ?? [];
  if (memoryFiles.length > 0) {
    const memoryBody = memoryFiles
      .map((entry) => `#### ${entry.name}\n\n${entry.content}`)
      .join("\n\n");
    parts.push(`### Studio memory (\`${memoryLocation}\`)\n\n${memoryBody}`);
  }

  const unloadedMemoryFiles = input.unloadedMemoryFiles ?? [];
  if (unloadedMemoryFiles.length > 0) {
    parts.push(
      `### More Studio memory\n\nToo long to load here. Read a file before work its name covers:\n\n${listNames(unloadedMemoryFiles, STUDIO_MEMORY_DIR)}`,
    );
  }

  const linkedProjects = input.linkedProjects ?? [];
  if (linkedProjects.length > 0) {
    const projectLines = linkedProjects.map(
      (project) =>
        `- ${project.title} (projectId: \`${project.id}\`, path: \`${project.workspaceRoot}\`)`,
    );
    parts.push(`### Linked projects\n\n${projectLines.join("\n")}`);
  }

  const trackedFolders = input.trackedFolders ?? [];
  if (trackedFolders.length > 0) {
    const folderLines = trackedFolders.map((folder) => `- ${folder.name} (\`${folder.path}\`)`);
    parts.push(`### Local folders\n\n${folderLines.join("\n")}`);
  }

  const contextFiles = input.contextFiles ?? [];
  if (contextFiles.length > 0) {
    parts.push(
      `### Studio files (\`${filesLocation}\`)\n\n${listNames(contextFiles, STUDIO_FILES_DIR)}`,
    );
  }

  const threads = input.threads ?? [];
  if (input.isMainChat && threads.length > 0) {
    const threadLines = threads.map(
      (thread) =>
        `- [${thread.status}] ${thread.title} (threadId: \`${thread.id}\`${thread.projectTitle ? `, project: ${thread.projectTitle}` : ""})`,
    );
    parts.push(`### Studio threads\n\n${threadLines.join("\n")}`);
  }

  return parts.join("\n\n");
}

export class StudioFolderError extends Schema.TaggedError<StudioFolderError>()(
  "StudioFolderError",
  {
    folder: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Failed to prepare the folder for the new Studio.";
  }
}

export class StudioCreateError extends Schema.TaggedError<StudioCreateError>()(
  "StudioCreateError",
  {
    workspaceRoot: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Failed to create the Studio.";
  }
}

export class StudioConvertError extends Schema.TaggedError<StudioConvertError>()(
  "StudioConvertError",
  {
    projectId: ProjectId,
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export type StudioServiceError = StudioFolderError | StudioCreateError | StudioConvertError;

export class StudioService extends Context.Service<
  StudioService,
  {
    readonly createStudio: (
      input: StudioCreateInput,
    ) => Effect.Effect<StudioCreateResult, StudioServiceError>;
    readonly convertProjectToStudio: (
      input: StudioConvertProjectInput,
    ) => Effect.Effect<StudioCreateResult, StudioServiceError>;
  }
>()("t3/project/StudioService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* ProjectService.ProjectService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;

  const studiosRoot = studioFolderRoot(config.baseDir, path);

  const claimStudioFolder = Effect.fn("StudioService.claimStudioFolder")(function* (name: string) {
    yield* fileSystem
      .makeDirectory(studiosRoot, { recursive: true })
      .pipe(Effect.mapError((cause) => new StudioFolderError({ folder: studiosRoot, cause })));
    const folderName = newProjectFolderName(name);
    for (let attempt = 1; attempt <= MAX_STUDIO_FOLDER_ATTEMPTS; attempt++) {
      const candidate = path.join(
        studiosRoot,
        attempt === 1 ? folderName : `${folderName}-${attempt}`,
      );
      const claimed = yield* fileSystem.makeDirectory(candidate).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
        Effect.mapError((cause) => new StudioFolderError({ folder: candidate, cause })),
      );
      if (claimed) {
        yield* fileSystem
          .makeDirectory(path.join(candidate, STUDIO_FILES_DIR), { recursive: true })
          .pipe(Effect.mapError((cause) => new StudioFolderError({ folder: candidate, cause })));
        yield* fileSystem
          .makeDirectory(path.join(candidate, STUDIO_MEMORY_DIR), { recursive: true })
          .pipe(Effect.mapError((cause) => new StudioFolderError({ folder: candidate, cause })));
        return candidate;
      }
    }
    return yield* new StudioFolderError({
      folder: path.join(studiosRoot, folderName),
      cause: `Every Studio folder name for "${folderName}" is taken.`,
    });
  });

  const createStudio: StudioService["Service"]["createStudio"] = Effect.fn(
    "StudioService.createStudio",
  )(function* (input) {
    const workspaceRoot = yield* claimStudioFolder(input.name);
    const removeFolder = fileSystem
      .remove(workspaceRoot, { recursive: true })
      .pipe(Effect.ignoreCause);

    const [projectUuid, threadUuid] = yield* Effect.all([random.uuidV4(), random.uuidV4()]).pipe(
      Effect.mapError((cause) => new StudioCreateError({ workspaceRoot, cause })),
      Effect.onError(() => removeFolder),
    );
    const projectId = ProjectId.make(projectUuid);
    const mainThreadId = ThreadId.make(threadUuid);

    const project = yield* projects
      .create({
        commandId: CommandId.make(`studio-project:${projectId}`),
        projectId,
        title: input.name,
        workspaceRoot,
        defaultModelSelection: input.modelSelection,
        studioMainThreadId: mainThreadId,
      })
      .pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) ||
          Option.exists(
            Cause.findErrorOption(exit.cause),
            (error) => error._tag === "ProjectConflictError",
          )
            ? Effect.void
            : projects.getByWorkspaceRoot(workspaceRoot, { includeDeleted: true }).pipe(
                Effect.flatMap((owner) => (Option.isNone(owner) ? removeFolder : Effect.void)),
                Effect.ignoreCause,
              ),
        ),
        Effect.mapError((cause) => new StudioCreateError({ workspaceRoot, cause })),
      );

    const hasLinkedProjects = (input.linkedProjectIds?.length ?? 0) > 0;
    const hasIcon = input.projectIcon !== undefined;
    if (hasLinkedProjects || hasIcon) {
      yield* projects
        .update({
          commandId: CommandId.make(`studio-project-meta:${projectId}`),
          projectId: project.id,
          ...(hasLinkedProjects ? { linkedProjectIds: input.linkedProjectIds } : {}),
          ...(hasIcon ? { projectIcon: input.projectIcon } : {}),
        })
        .pipe(Effect.mapError((cause) => new StudioCreateError({ workspaceRoot, cause })));
    }

    yield* orchestrator
      .dispatch({
        type: "thread.create",
        commandId: CommandId.make(`studio-main-thread:${mainThreadId}`),
        threadId: mainThreadId,
        projectId: project.id,
        title: input.name,
        modelSelection: input.modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.mapError((cause) => new StudioCreateError({ workspaceRoot, cause })));

    const trimmedInstructions = input.instructions?.trim();
    if (trimmedInstructions) {
      yield* fileSystem
        .writeFileString(
          path.join(workspaceRoot, STUDIO_INSTRUCTIONS_FILE),
          `${trimmedInstructions}\n`,
        )
        .pipe(Effect.mapError((cause) => new StudioCreateError({ workspaceRoot, cause })));
    }

    return {
      projectId: project.id,
      mainThreadId,
      workspaceRoot,
    };
  });

  const convertProjectToStudio: StudioService["Service"]["convertProjectToStudio"] = Effect.fn(
    "StudioService.convertProjectToStudio",
  )(function* (input) {
    const stored = yield* projects.getById(input.projectId).pipe(
      Effect.mapError(
        (cause) =>
          new StudioConvertError({
            projectId: input.projectId,
            reason: "Failed to load the project.",
            cause,
          }),
      ),
    );
    if (Option.isNone(stored) || stored.value.deletedAt !== null) {
      return yield* new StudioConvertError({
        projectId: input.projectId,
        reason: "Project not found.",
      });
    }
    const project = stored.value;
    const resolvedScratch = scratchFolderRoot(config.baseDir, path);
    const resolvedWorkspace = path.resolve(project.workspaceRoot);
    const realWorkspace = yield* fileSystem
      .realPath(resolvedWorkspace)
      .pipe(Effect.orElseSucceed(() => resolvedWorkspace));
    const realScratch = yield* fileSystem
      .realPath(resolvedScratch)
      .pipe(Effect.orElseSucceed(() => resolvedScratch));
    if (resolvedWorkspace === resolvedScratch || realWorkspace === realScratch) {
      return yield* new StudioConvertError({
        projectId: input.projectId,
        reason: "Cannot convert the scratch workspace into a Studio.",
      });
    }
    if (project.studioMainThreadId != null) {
      return {
        projectId: project.id,
        mainThreadId: project.studioMainThreadId,
        workspaceRoot: project.workspaceRoot,
      };
    }

    const threadUuid = yield* random.uuidV4().pipe(
      Effect.mapError(
        (cause) =>
          new StudioConvertError({
            projectId: project.id,
            reason: "Failed to allocate a main chat thread for this Studio.",
            cause,
          }),
      ),
    );
    const mainThreadId = ThreadId.make(threadUuid);

    yield* orchestrator
      .dispatch({
        type: "thread.create",
        commandId: CommandId.make(`studio-convert-thread:${project.id}:${mainThreadId}`),
        threadId: mainThreadId,
        projectId: project.id,
        title: project.title,
        modelSelection: input.modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new StudioConvertError({
              projectId: project.id,
              reason: "Failed to create the Studio main chat thread.",
              cause,
            }),
        ),
      );

    yield* projects
      .update({
        commandId: CommandId.make(`studio-convert-project:${project.id}:${mainThreadId}`),
        projectId: project.id,
        studioMainThreadId: mainThreadId,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new StudioConvertError({
              projectId: project.id,
              reason: "Failed to enable Studio mode on this project.",
              cause,
            }),
        ),
      );

    const trimmedInstructions = input.instructions?.trim();
    if (trimmedInstructions) {
      yield* fileSystem
        .writeFileString(
          path.join(project.workspaceRoot, STUDIO_INSTRUCTIONS_FILE),
          `${trimmedInstructions}\n`,
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new StudioConvertError({
                projectId: project.id,
                reason: "Failed to save Studio instructions.",
                cause,
              }),
          ),
        );
    }

    return {
      projectId: project.id,
      mainThreadId,
      workspaceRoot: project.workspaceRoot,
    };
  });

  return StudioService.of({
    createStudio,
    convertProjectToStudio,
  });
});

export const layer = Layer.effect(StudioService, make);
