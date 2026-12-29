import { useAtomValue } from "@effect/atom-react";
import { studioDirectoryEntries, studioEntryName } from "@t3tools/client-runtime/studio-files";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectEntry } from "@t3tools/contracts/project";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T } from "gt-react";
import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { projectEnvironment } from "~/state/projects";

interface StudioFileListProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly entries: ReadonlyArray<ProjectEntry>;
  readonly memory?: boolean;
  readonly onOpenFile: (path: string) => void;
}

/** Files and folders of a Studio folder. A folder opens in place and is read when it does. */
export function StudioFileList({ entries, ...props }: StudioFileListProps) {
  return (
    <div className="flex flex-col gap-0.5">
      {entries.map((entry) =>
        entry.kind === "directory" ? (
          <FolderRow key={entry.path} {...props} path={entry.path} />
        ) : (
          <button
            key={entry.path}
            type="button"
            onClick={() => props.onOpenFile(entry.path)}
            className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/50"
          >
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-md",
                props.memory ? "bg-guest/12 text-guest" : "bg-error/12 text-error",
              )}
            >
              {props.memory ? (
                <BrainIcon className="size-3.5" />
              ) : (
                <FileTextIcon className="size-3.5" />
              )}
            </span>
            <span className="truncate text-sm text-foreground">{studioEntryName(entry.path)}</span>
          </button>
        ),
      )}
    </div>
  );
}

function FolderRow(props: Omit<StudioFileListProps, "entries"> & { readonly path: string }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/50"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-success/12 text-success">
          <FolderIcon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-foreground">
          {studioEntryName(props.path)}
        </span>
        <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open ? <FolderContents {...props} /> : null}
    </div>
  );
}

function FolderContents({
  path,
  ...props
}: Omit<StudioFileListProps, "entries"> & { readonly path: string }) {
  const result = useAtomValue(
    projectEnvironment.listEntries({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, directoryPath: path },
    }),
  );
  const entries = AsyncResult.isSuccess(result)
    ? studioDirectoryEntries(result.value.entries)
    : null;
  return (
    <div className="ms-5 border-s border-border/60 ps-2">
      {entries !== null && entries.length > 0 ? (
        <StudioFileList {...props} entries={entries} />
      ) : (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {entries !== null ? (
            <T>Empty folder</T>
          ) : AsyncResult.isFailure(result) ? (
            <T>Could not open this folder.</T>
          ) : (
            <T>Loading…</T>
          )}
        </p>
      )}
    </div>
  );
}
