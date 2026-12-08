import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

export const mcpAppDialogRequestAtom = Atom.make<{
  readonly environmentId: EnvironmentId | null;
  readonly appId?: string;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("mcp:use-in-another-app"));

/** Opens the wizard for `environmentId`, or for the one Sharing & access picks when null. */
export function openUseInAnotherApp(
  environmentId: EnvironmentId | null,
  options?: { readonly appId?: string },
): void {
  appAtomRegistry.set(mcpAppDialogRequestAtom, {
    environmentId,
    ...(options?.appId ? { appId: options.appId } : {}),
  });
}

export function closeUseInAnotherApp(): void {
  appAtomRegistry.set(mcpAppDialogRequestAtom, null);
}
