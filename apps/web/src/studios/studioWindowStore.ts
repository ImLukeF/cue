import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { findOwningStudio } from "@t3tools/client-runtime/studio-threads";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { create } from "zustand";

import { rightPanelHostRef, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentProjects } from "../state/projects";
import { environmentThreadShells } from "../state/threads";

/** The thread floating over each Studio chat, by the key of the chat beneath it. */
export const useStudioWindowStore = create<{
  readonly byThreadKey: Readonly<Record<string, ThreadId>>;
}>(() => ({ byThreadKey: {} }));

export function openStudioWindow(ref: ScopedThreadRef, threadId: ThreadId): void {
  const host = rightPanelHostRef(ref);
  if (threadId === host.threadId) return;
  useStudioWindowStore.setState((state) => ({
    byThreadKey: { ...state.byThreadKey, [scopedThreadKey(host)]: threadId },
  }));
}

export function closeStudioWindow(ref: ScopedThreadRef): void {
  useStudioWindowStore.setState((state) => {
    const { [scopedThreadKey(ref)]: closed, ...byThreadKey } = state.byThreadKey;
    return closed === undefined ? state : { byThreadKey };
  });
}

const threadStudioFamily = Atom.family((key: string) =>
  Atom.make((get) => {
    const ref = parseScopedThreadKey(key);
    const thread = ref === null ? null : get(environmentThreadShells.quietThreadShellAtom(ref));
    return thread === null ? null : findOwningStudio(get(environmentProjects.projectsAtom), thread);
  }).pipe(Atom.withLabel(`web-thread-studio:${key}`)),
);
const NO_STUDIO_ATOM = Atom.make(null).pipe(Atom.withLabel("web-thread-studio:none"));

/** The Studio a thread belongs to, as its main chat or as one of the threads it runs. */
export function useThreadStudio(ref: ScopedThreadRef | null) {
  return useAtomValue(ref === null ? NO_STUDIO_ATOM : threadStudioFamily(scopedThreadKey(ref)));
}

export function readThreadStudio(ref: ScopedThreadRef) {
  return appAtomRegistry.get(threadStudioFamily(scopedThreadKey(ref)));
}

/** Opens a thread with `ref`'s chat: in a window over a Studio chat, in the right panel elsewhere. */
export function openThreadBeside(ref: ScopedThreadRef, threadId: ThreadId): void {
  if (readThreadStudio(ref) === null) useRightPanelStore.getState().openThread(ref, threadId);
  else openStudioWindow(ref, threadId);
}
