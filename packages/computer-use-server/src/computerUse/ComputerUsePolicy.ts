import type {
  ComputerUseSettings,
  ComputerUseToolMode,
} from "@t3tools/computer-use-contracts/settings";

import {
  type ComputerUseToolDefinition,
  getComputerUseToolDefinition,
  sanitizeComputerUseArgs,
  summarizeComputerUseArgs,
} from "./ComputerUseToolDefinitions.ts";
import { isSensitiveApp } from "./SensitiveApps.ts";

/**
 * What a thread's interaction mode allows: `allow` observes and controls,
 * `observe-only` only reads, `deny` refuses every computer-use tool.
 */
export interface ComputerUseInteractionMode {
  readonly displayName: string;
  readonly safety: { readonly computerUse: "allow" | "observe-only" | "deny" };
}

export interface ComputerUsePolicyDecision {
  readonly allowed: boolean;
  readonly reason?: string;
  readonly requiresApproval: boolean;
  readonly sanitizedArgs: Record<string, unknown>;
  readonly detail: string;
}

function usesCoordinates(args: Record<string, unknown>): boolean {
  return (
    typeof args.x === "number" ||
    typeof args.y === "number" ||
    typeof args.fromX === "number" ||
    typeof args.fromY === "number" ||
    typeof args.toX === "number" ||
    typeof args.toY === "number"
  );
}

/** Whether the tool acts on one app, judged by its definition, not by the arguments passed. */
function targetsApp(tool: ComputerUseToolDefinition): boolean {
  const properties = tool.inputSchema.properties;
  return (
    tool.mode === "action" ||
    (typeof properties === "object" && properties !== null && "app" in properties)
  );
}

/**
 * The allowlist applies only to tools that target an app; such a tool without `app` is refused.
 * Every screenshot targets an app, so the allowlist also rules out whole-screen captures.
 */
function appAllowed(
  settings: ComputerUseSettings,
  tool: ComputerUseToolDefinition,
  args: Record<string, unknown>,
): boolean {
  if (settings.allowedApps.length === 0 || !targetsApp(tool)) {
    return true;
  }
  const app = typeof args.app === "string" ? args.app.trim().toLowerCase() : "";
  if (!app) {
    return false;
  }
  return settings.allowedApps.some((entry) => entry.trim().toLowerCase() === app);
}

/** Why the settings or the thread's mode rule out reading (`observe`) or acting, whatever the app. */
function modeDenial(
  mode: ComputerUseToolMode,
  settings: ComputerUseSettings,
  interactionMode: ComputerUseInteractionMode | undefined,
): string | undefined {
  if (!settings.enabled) return "Computer use is disabled in Settings.";
  if (interactionMode?.safety.computerUse === "deny") {
    return `Computer use is unavailable in ${interactionMode.displayName} mode.`;
  }
  if (mode === "observe") return undefined;
  if (settings.mode !== "control") return "Computer control mode is disabled in Settings.";
  if (interactionMode?.safety.computerUse === "observe-only") {
    return `Computer control actions are unavailable in ${interactionMode.displayName} mode.`;
  }
  return undefined;
}

/** Why a take-over job may not start. Scuba itself keeps to the app rules once it runs. */
export function takeOverDenial(input: {
  readonly settings: ComputerUseSettings;
  readonly interactionMode: ComputerUseInteractionMode;
}): string | undefined {
  const { settings, interactionMode } = input;
  return (
    modeDenial("action", settings, interactionMode) ??
    (settings.allowTakeOver ? undefined : "Taking over the screen is turned off in Settings.")
  );
}

function callDenial(
  tool: ComputerUseToolDefinition,
  input: Parameters<typeof evaluateComputerUsePolicy>[0],
): string | undefined {
  const { args, settings } = input;
  const denial = modeDenial(tool.mode, settings, input.interactionMode);
  if (denial !== undefined) return denial;
  if (!appAllowed(settings, tool, args)) {
    return "Computer action blocked: target app is not in the allowed apps list.";
  }
  if (isSensitiveApp(args.app)) {
    return "Computer action blocked: target app looks like a credential or payment surface.";
  }
  if (tool.mode === "action" && !settings.allowCoordinateFallback && usesCoordinates(args)) {
    return "Coordinate-based computer control is disabled in Settings.";
  }
  return undefined;
}

export function evaluateComputerUsePolicy(input: {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly settings: ComputerUseSettings;
  readonly interactionMode?: ComputerUseInteractionMode;
}): ComputerUsePolicyDecision {
  const tool = getComputerUseToolDefinition(input.toolName);
  const reason = tool ? callDenial(tool, input) : `Unknown computer-use tool: ${input.toolName}.`;
  return {
    allowed: reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    requiresApproval:
      reason === undefined && tool?.mode === "action" && input.settings.requireActionApproval,
    sanitizedArgs: sanitizeComputerUseArgs(input.args),
    detail: summarizeComputerUseArgs(input.toolName, input.args),
  };
}
