import * as Schema from "effect/Schema";

/** Developer tools outside the coding agents that "Update everything" keeps current on each machine. */
export const MACHINE_TOOL_NAMES = ["gh", "node", "pnpm"] as const;
export const MachineToolName = Schema.Literals(MACHINE_TOOL_NAMES);
export type MachineToolName = typeof MachineToolName.Type;

/** How the tool was installed, which decides how it updates. "other" is left to the machine. */
export const MachineToolSource = Schema.Literals([
  "homebrew",
  "apt",
  "npm",
  "corepack",
  "other",
  "missing",
]);
export type MachineToolSource = typeof MachineToolSource.Type;

export const MachineTool = Schema.Struct({
  name: MachineToolName,
  version: Schema.NullOr(Schema.String),
  latestVersion: Schema.NullOr(Schema.String),
  source: MachineToolSource,
  /** A newer version exists and this machine can install it itself. */
  updateAvailable: Schema.Boolean,
});
export type MachineTool = typeof MachineTool.Type;

export const MachineToolsCheckInput = Schema.Struct({});
export const MachineToolsCheckResult = Schema.Struct({ tools: Schema.Array(MachineTool) });
export type MachineToolsCheckResult = typeof MachineToolsCheckResult.Type;

export const MachineToolsUpdateInput = Schema.Struct({ names: Schema.Array(MachineToolName) });
export const MachineToolUpdateResult = Schema.Struct({
  name: MachineToolName,
  ok: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
});
export const MachineToolsUpdateResult = Schema.Struct({
  results: Schema.Array(MachineToolUpdateResult),
});
export type MachineToolsUpdateResult = typeof MachineToolsUpdateResult.Type;
