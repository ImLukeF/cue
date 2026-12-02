import type {
  EnvironmentId,
  ProjectId,
  ProviderApprovalDecision,
  ProviderInstanceId,
  ProviderInteractionMode,
  RuntimeMode,
  ServerProviderModel,
} from "@t3tools/contracts";
import type { VoiceOption } from "@t3tools/tasks-contracts/v1";

import {
  isProviderInstanceHealthy,
  isProviderInstanceRunnable,
  type ProviderInstanceEntry,
} from "../../../../apps/web/src/providerInstances.ts";

export interface MatchableProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly workspaceRoot?: string | null;
}

export interface MatchedProviderModel {
  readonly instanceId: ProviderInstanceId;
  readonly modelSlug: string;
  readonly displayName: string;
  readonly providerName: string;
}

export interface MatchablePlanTask {
  readonly id: string;
  readonly title: string;
  readonly description?: string | null;
  readonly status: string;
  readonly tags: readonly string[];
}

export type SettingsRoute =
  | "/settings/general"
  | "/settings/voice"
  | "/settings/appearance"
  | "/settings/providers"
  | "/settings/chat"
  | "/settings/diffs"
  | "/settings/keybindings"
  | "/settings/threads"
  | "/settings/browser"
  | "/settings/devices"
  | "/settings/scheduled-tasks"
  | "/settings/projects"
  | "/settings/source-control"
  | "/settings/worktrees"
  | "/settings/connections"
  | "/settings/access"
  | "/settings/secrets"
  | "/settings/maintenance"
  | "/settings/labs"
  | "/settings/about"
  | "/settings/archived"
  | "/settings/instructions";

function normalizeQuery(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replaceAll(/[_\-/\\.,:;!?]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
}

function tokenize(normalized: string): ReadonlyArray<string> {
  if (!normalized) return [];
  const all = normalized.split(" ").filter(Boolean);
  const meaningful = all.filter((token) => token.length >= 2 || /^\d+$/.test(token));
  return meaningful.length > 0 ? meaningful : all;
}

function pathBasename(workspaceRoot: string | null | undefined): string {
  if (!workspaceRoot) return "";
  const trimmed = workspaceRoot.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? "";
}

/** Fuzzy-matches a spoken project name against titles and workspace folder basenames. */
export function findMatchingProject<T extends MatchableProject>(
  projects: readonly T[],
  query: string,
): T | null {
  const cleanQuery = normalizeQuery(query);
  if (!cleanQuery) return null;

  const queryTokens = tokenize(cleanQuery);
  let best: T | null = null;
  let bestScore = 0;

  for (const project of projects) {
    const titleLower = normalizeQuery(project.title);
    const baseLower = normalizeQuery(pathBasename(project.workspaceRoot));
    const combined = `${titleLower} ${baseLower}`.trim();

    let score = 0;
    if (titleLower === cleanQuery) {
      score = 120;
    } else if (baseLower && baseLower === cleanQuery) {
      score = 110;
    } else if (titleLower.startsWith(cleanQuery)) {
      score = 95;
    } else if (baseLower && baseLower.startsWith(cleanQuery)) {
      score = 88;
    } else if (titleLower.includes(cleanQuery)) {
      score = 80;
    } else if (baseLower && baseLower.includes(cleanQuery)) {
      score = 72;
    } else if (queryTokens.length > 0) {
      let matched = 0;
      let hitCount = 0;
      for (const token of queryTokens) {
        if (titleLower.includes(token)) {
          matched += 2;
          hitCount += 1;
        } else if (combined.includes(token)) {
          matched += 1;
          hitCount += 1;
        }
      }
      if (hitCount > 0 && hitCount * 2 >= queryTokens.length) {
        score = matched * 15 + (hitCount === queryTokens.length ? 10 : 0);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = project;
    }
  }

  return bestScore > 0 ? best : null;
}

function extractModelVersionRank(model: ServerProviderModel): number {
  const source = `${model.slug} ${model.name}`.toLowerCase();
  const match = /(?:^|[\s\-_/])(\d)(?:[.\-_](\d{1,2}))?(?:$|[\s\-_/])/.exec(source);
  if (!match?.[1]) return 0;
  const major = Number.parseInt(match[1], 10);
  const minor = match[2] ? Number.parseInt(match[2], 10) : 0;
  if (!Number.isFinite(major)) return 0;
  return major * 100 + (Number.isFinite(minor) ? Math.min(minor, 99) : 0);
}

function modelHasVersion(model: ServerProviderModel, major: string, minor?: string): boolean {
  const source = `${model.slug} ${model.name} ${model.shortName ?? ""}`.toLowerCase();
  if (minor !== undefined) {
    const pattern = new RegExp(`(?:^|[\\s\\-_/])${major}[.\\-_]${minor}(?:$|[\\s\\-_/])`);
    return pattern.test(source);
  }
  const pattern = new RegExp(`(?:^|[\\s\\-_/])${major}(?:[.\\-_]|$|[\\s\\-_/])`);
  return pattern.test(source);
}

function unavailableSubProviders(entry: ProviderInstanceEntry): ReadonlySet<string> {
  const unavailable = new Set<string>();
  for (const sub of entry.snapshot.subProviders ?? []) {
    if (sub.unavailableReason !== undefined) {
      unavailable.add(sub.name);
    }
  }
  return unavailable;
}

function isModelUsable(
  model: ServerProviderModel,
  blockedSubProviders: ReadonlySet<string>,
): boolean {
  if (model.subProvider !== undefined && blockedSubProviders.has(model.subProvider)) {
    return false;
  }
  return true;
}

/**
 * Fuzzy-matches a spoken model name or provider alias against runnable provider instances,
 * preferring healthy instances and newer non-legacy models on ties.
 */
export function findMatchingModel(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  query: string,
): MatchedProviderModel | null {
  const rawLower = query.trim().toLowerCase();
  const cleanQuery = normalizeQuery(query);
  if (!cleanQuery) return null;

  const runnableEntries = entries.filter(isProviderInstanceRunnable);
  if (runnableEntries.length === 0) return null;

  const queryTokens = tokenize(cleanQuery);
  const requestedVersion = /(?:^|\s)(\d)(?:[.\s](\d{1,2}))?(?:$|\s)/.exec(cleanQuery);
  const requestedMajor = requestedVersion?.[1];
  const requestedMinor = requestedVersion?.[2];

  const wantsOpus = /\bopus\b/.test(cleanQuery);
  const wantsSonnet = /\bsonnet\b/.test(cleanQuery);
  const wantsHaiku = /\bhaiku\b/.test(cleanQuery);
  const wantsGemini = /\bgemini\b/.test(cleanQuery);
  const wantsGeminiFlash = wantsGemini && /\bflash\b/.test(cleanQuery);
  const wantsGeminiPro = wantsGemini && /\bpro\b/.test(cleanQuery);
  const wantsCodex = /\bcodex\b/.test(cleanQuery);
  const wantsGpt = /\bgpt\b/.test(cleanQuery);
  const wantsO3 = /\bo3\b/.test(cleanQuery);
  const wantsO4 = /\bo4\b/.test(cleanQuery);
  const isProviderOnlyQuery =
    cleanQuery === "claude" ||
    cleanQuery === "codex" ||
    cleanQuery === "openai" ||
    cleanQuery === "cursor" ||
    cleanQuery === "gemini" ||
    cleanQuery === "antigravity" ||
    cleanQuery === "opencode" ||
    cleanQuery === "grok";

  let best: MatchedProviderModel | null = null;
  let bestScore = 0;

  for (const entry of runnableEntries) {
    const blockedSubs = unavailableSubProviders(entry);
    const healthyBonus = isProviderInstanceHealthy(entry) ? 25 : 0;
    const defaultInstanceBonus = entry.isDefault ? 6 : 0;
    const providerNameNorm = normalizeQuery(entry.displayName);
    const driverNorm = normalizeQuery(entry.driverKind);
    const instanceIdNorm = normalizeQuery(entry.instanceId);
    const providerMatchedExact =
      providerNameNorm === cleanQuery ||
      driverNorm === cleanQuery ||
      instanceIdNorm === cleanQuery ||
      (cleanQuery === "claude" && driverNorm === "claudeagent") ||
      (cleanQuery === "openai" && driverNorm === "codex");

    for (const model of entry.models) {
      if (!isModelUsable(model, blockedSubs)) continue;

      const slugLower = model.slug.toLowerCase();
      const slugNorm = normalizeQuery(model.slug);
      const nameNorm = normalizeQuery(model.name);
      const shortNorm = normalizeQuery(model.shortName ?? "");
      const aliasesNorm = (model.aliases ?? []).map(normalizeQuery);
      const combined = `${slugNorm} ${nameNorm} ${shortNorm} ${aliasesNorm.join(" ")}`.trim();

      let score = 0;

      if (slugLower === rawLower || slugNorm === cleanQuery) {
        score = 220;
      } else if (aliasesNorm.includes(cleanQuery)) {
        score = 205;
      } else if (nameNorm === cleanQuery || (shortNorm && shortNorm === cleanQuery)) {
        score = 195;
      } else if (wantsOpus && /\bopus\b/.test(combined)) {
        score = 165;
      } else if (wantsSonnet && /\bsonnet\b/.test(combined)) {
        score = 165;
      } else if (wantsHaiku && /\bhaiku\b/.test(combined)) {
        score = 165;
      } else if (wantsGeminiFlash && /\bgemini\b/.test(combined) && /\bflash\b/.test(combined)) {
        score = 165;
      } else if (wantsGeminiPro && /\bgemini\b/.test(combined) && /\bpro\b/.test(combined)) {
        score = 165;
      } else if (
        wantsGemini &&
        !wantsGeminiFlash &&
        !wantsGeminiPro &&
        /\bgemini\b/.test(combined)
      ) {
        score = 150 + (/\bpro\b/.test(combined) ? 8 : 0);
      } else if (wantsO3 && /\bo3\b/.test(combined)) {
        score = 165;
      } else if (wantsO4 && /\bo4\b/.test(combined)) {
        score = 165;
      } else if (wantsGpt && !wantsCodex && /\bgpt\b/.test(combined)) {
        score = 155 + (/\bcodex\b/.test(combined) ? 0 : 8);
      } else if (wantsCodex && (/\bcodex\b/.test(combined) || driverNorm === "codex")) {
        score = /\bcodex\b/.test(combined) ? 160 : 140;
      } else if (wantsGpt && /\bgpt\b/.test(combined)) {
        score = 155;
      } else if (
        slugNorm.includes(cleanQuery) ||
        nameNorm.includes(cleanQuery) ||
        (shortNorm && shortNorm.includes(cleanQuery))
      ) {
        score = 135;
      } else if (providerMatchedExact) {
        score = 120;
      } else if (queryTokens.length > 0) {
        let modelHits = 0;
        let providerHits = 0;
        for (const token of queryTokens) {
          if (combined.includes(token)) {
            modelHits += 1;
          } else if (
            providerNameNorm.includes(token) ||
            driverNorm.includes(token) ||
            instanceIdNorm.includes(token)
          ) {
            providerHits += 1;
          }
        }
        const totalHits = modelHits + providerHits;
        if (modelHits > 0 || (providerHits > 0 && isProviderOnlyQuery)) {
          score = modelHits * 25 + providerHits * 12 + (totalHits === queryTokens.length ? 20 : 0);
        }
      }

      if (score === 0) continue;

      if (requestedMajor !== undefined) {
        if (modelHasVersion(model, requestedMajor, requestedMinor)) {
          score += 35;
        } else if (modelHasVersion(model, requestedMajor)) {
          score += 12;
        } else {
          score -= 10;
        }
      }

      const versionTieBreaker = extractModelVersionRank(model) * 0.01;
      const legacyPenalty = model.isLegacy ? -20 : 4;
      const defaultModelBonus = model.isDefault && !model.isCustom ? 6 : 0;
      const customPenalty = model.isCustom ? -2 : 0;
      const total =
        score +
        healthyBonus +
        defaultInstanceBonus +
        legacyPenalty +
        defaultModelBonus +
        customPenalty +
        versionTieBreaker;

      if (total > bestScore) {
        bestScore = total;
        best = {
          instanceId: entry.instanceId,
          modelSlug: model.slug,
          displayName: model.name || model.shortName || model.slug,
          providerName: entry.displayName,
        };
      }
    }
  }

  return best;
}

const SETTINGS_ROUTE_ALIASES: ReadonlyArray<readonly [string, SettingsRoute]> = [
  ["voice", "/settings/voice"],
  ["audio", "/settings/voice"],
  ["tts", "/settings/voice"],
  ["speech", "/settings/voice"],
  ["microphone", "/settings/voice"],
  ["mic", "/settings/voice"],
  ["elevenlabs", "/settings/voice"],
  ["appearance", "/settings/appearance"],
  ["theme", "/settings/appearance"],
  ["themes", "/settings/appearance"],
  ["dark mode", "/settings/appearance"],
  ["light mode", "/settings/appearance"],
  ["colors", "/settings/appearance"],
  ["display", "/settings/appearance"],
  ["providers", "/settings/providers"],
  ["provider", "/settings/providers"],
  ["models", "/settings/providers"],
  ["model", "/settings/providers"],
  ["agents", "/settings/providers"],
  ["general", "/settings/general"],
  ["main", "/settings/general"],
  ["default", "/settings/general"],
  ["preferences", "/settings/general"],
  ["chat", "/settings/chat"],
  ["composer", "/settings/chat"],
  ["diffs", "/settings/diffs"],
  ["diff", "/settings/diffs"],
  ["keybindings", "/settings/keybindings"],
  ["keybinding", "/settings/keybindings"],
  ["shortcuts", "/settings/keybindings"],
  ["shortcut", "/settings/keybindings"],
  ["keyboard", "/settings/keybindings"],
  ["hotkeys", "/settings/keybindings"],
  ["threads", "/settings/threads"],
  ["thread", "/settings/threads"],
  ["browser", "/settings/browser"],
  ["preview", "/settings/browser"],
  ["integrations", "/settings/browser"],
  ["devices", "/settings/devices"],
  ["device", "/settings/devices"],
  ["mobile", "/settings/devices"],
  ["simulator", "/settings/devices"],
  ["scheduled tasks", "/settings/scheduled-tasks"],
  ["scheduled task", "/settings/scheduled-tasks"],
  ["schedules", "/settings/scheduled-tasks"],
  ["schedule", "/settings/scheduled-tasks"],
  ["cron", "/settings/scheduled-tasks"],
  ["automations", "/settings/scheduled-tasks"],
  ["projects", "/settings/projects"],
  ["project", "/settings/projects"],
  ["repositories", "/settings/projects"],
  ["repos", "/settings/projects"],
  ["source control", "/settings/source-control"],
  ["git", "/settings/source-control"],
  ["github", "/settings/source-control"],
  ["worktrees", "/settings/worktrees"],
  ["worktree", "/settings/worktrees"],
  ["connections", "/settings/connections"],
  ["connection", "/settings/connections"],
  ["remote", "/settings/connections"],
  ["machines", "/settings/connections"],
  ["environments", "/settings/connections"],
  ["access", "/settings/access"],
  ["permissions", "/settings/access"],
  ["security", "/settings/access"],
  ["secrets", "/settings/secrets"],
  ["secret", "/settings/secrets"],
  ["api keys", "/settings/secrets"],
  ["maintenance", "/settings/maintenance"],
  ["storage", "/settings/maintenance"],
  ["cache", "/settings/maintenance"],
  ["labs", "/settings/labs"],
  ["lab", "/settings/labs"],
  ["experimental", "/settings/labs"],
  ["about", "/settings/about"],
  ["version", "/settings/about"],
  ["archived", "/settings/archived"],
  ["archive", "/settings/archived"],
  ["archived threads", "/settings/archived"],
  ["instructions", "/settings/instructions"],
  ["instruction", "/settings/instructions"],
  ["prompts", "/settings/instructions"],
  ["rules", "/settings/instructions"],
];

const SETTINGS_ROUTE_MAP = new Map<string, SettingsRoute>(SETTINGS_ROUTE_ALIASES);

/** Maps a spoken Settings section name to its exact Cue route, or null if unrecognized. */
export function resolveSettingsRoute(section?: string | null): SettingsRoute | null {
  if (section === undefined || section === null || section.trim().length === 0) {
    return "/settings/general";
  }

  const normalized = normalizeQuery(section);
  if (!normalized) return "/settings/general";

  const direct = SETTINGS_ROUTE_MAP.get(normalized);
  if (direct) return direct;

  const stripped = normalized
    .replace(/\b(?:settings|setting|page|tab|section|menu|panel)\b/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

  if (!stripped) return "/settings/general";

  const strippedMatch = SETTINGS_ROUTE_MAP.get(stripped);
  if (strippedMatch) return strippedMatch;

  for (const [alias, route] of SETTINGS_ROUTE_ALIASES) {
    if (stripped.startsWith(`${alias} `) || stripped.endsWith(` ${alias}`)) {
      return route;
    }
  }

  return null;
}

/** Active Plan items, as SimplePlanView lists them. */
export function isActivePlanTask(task: {
  readonly status: string;
  readonly tags: readonly string[];
}): boolean {
  const status = task.status.trim().toLowerCase();
  if (status === "done" || status === "cancelled") return false;
  return (
    status === "idea" ||
    status === "backlog" ||
    task.tags.some((tag) => tag.trim().toLowerCase() === "plan")
  );
}

/** Fuzzy-matches a spoken query against active Plan items by title or description. */
export function findMatchingPlanTask<T extends MatchablePlanTask>(
  tasks: readonly T[],
  query: string,
): T | null {
  const cleanQuery = normalizeQuery(query);
  if (!cleanQuery) return null;

  const queryTokens = tokenize(cleanQuery);
  let best: T | null = null;
  let bestScore = 0;

  for (const task of tasks) {
    if (!isActivePlanTask(task)) continue;

    const titleLower = normalizeQuery(task.title);
    const descLower = normalizeQuery(task.description ?? "");

    let score = 0;
    if (titleLower === cleanQuery) {
      score = 120;
    } else if (titleLower.startsWith(cleanQuery)) {
      score = 100;
    } else if (titleLower.includes(cleanQuery)) {
      score = 85;
    } else if (descLower && descLower.includes(cleanQuery)) {
      score = 60;
    } else if (queryTokens.length > 0) {
      let matched = 0;
      let hitCount = 0;
      for (const token of queryTokens) {
        if (titleLower.includes(token)) {
          matched += 2;
          hitCount += 1;
        } else if (descLower.includes(token)) {
          matched += 1;
          hitCount += 1;
        }
      }
      if (hitCount > 0 && hitCount * 2 >= queryTokens.length) {
        score = matched * 15 + (hitCount === queryTokens.length ? 10 : 0);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = task;
    }
  }

  return bestScore > 0 ? best : null;
}

/** Fuzzy-matches a spoken voice name or id against available ElevenLabs voices. */
export function findMatchingVoice<T extends Pick<VoiceOption, "id" | "name" | "label">>(
  voices: readonly T[],
  query: string,
): T | null {
  const rawLower = query.trim().toLowerCase();
  const cleanQuery = normalizeQuery(query);
  if (!cleanQuery) return null;

  const queryTokens = tokenize(cleanQuery);
  let best: T | null = null;
  let bestScore = 0;

  for (const voice of voices) {
    const idLower = voice.id.trim().toLowerCase();
    const nameNorm = normalizeQuery(voice.name);
    const labelNorm = normalizeQuery(voice.label);
    const combined = `${nameNorm} ${labelNorm}`.trim();

    let score = 0;
    if (idLower === rawLower) {
      score = 130;
    } else if (nameNorm === cleanQuery) {
      score = 120;
    } else if (nameNorm.startsWith(cleanQuery)) {
      score = 100;
    } else if (nameNorm.includes(cleanQuery)) {
      score = 85;
    } else if (labelNorm && labelNorm.includes(cleanQuery)) {
      score = 65;
    } else if (queryTokens.length > 0) {
      let matched = 0;
      let hitCount = 0;
      for (const token of queryTokens) {
        if (nameNorm.includes(token)) {
          matched += 2;
          hitCount += 1;
        } else if (combined.includes(token)) {
          matched += 1;
          hitCount += 1;
        }
      }
      if (hitCount > 0 && hitCount * 2 >= queryTokens.length) {
        score = matched * 15 + (hitCount === queryTokens.length ? 10 : 0);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return bestScore > 0 ? best : null;
}

/** Normalizes a spoken or enum approval decision into a ProviderApprovalDecision. */
export function normalizeApprovalDecision(
  raw: string | null | undefined,
): ProviderApprovalDecision | null {
  if (!raw) return null;
  const clean = normalizeQuery(raw);
  if (!clean) return null;

  if (
    clean === "accept session" ||
    clean === "acceptforsession" ||
    clean === "session" ||
    clean === "always" ||
    clean === "accept always" ||
    clean === "allow always" ||
    clean === "for session" ||
    clean === "this session"
  ) {
    return "acceptForSession";
  }

  if (
    clean === "accept" ||
    clean === "yes" ||
    clean === "yeah" ||
    clean === "yep" ||
    clean === "approve" ||
    clean === "approved" ||
    clean === "allow" ||
    clean === "ok" ||
    clean === "okay" ||
    clean === "once" ||
    clean === "accept once"
  ) {
    return "accept";
  }

  if (
    clean === "decline" ||
    clean === "deny" ||
    clean === "denied" ||
    clean === "reject" ||
    clean === "rejected" ||
    clean === "no" ||
    clean === "nope" ||
    clean === "cancel" ||
    clean === "block"
  ) {
    return "decline";
  }

  return null;
}

/** Normalizes a spoken or enum interaction mode string. */
export function normalizeInteractionMode(
  raw: string | null | undefined,
): ProviderInteractionMode | null {
  if (!raw) return null;
  const clean = normalizeQuery(raw);
  if (clean === "default" || clean === "normal" || clean === "chat" || clean === "build") {
    return "default";
  }
  if (clean === "plan" || clean === "planning") {
    return "plan";
  }
  return null;
}

/** Normalizes a spoken or enum runtime permission mode string. */
export function normalizeRuntimeMode(raw: string | null | undefined): RuntimeMode | null {
  if (!raw) return null;
  const clean = normalizeQuery(raw);
  if (clean === "approval required" || clean === "ask" || clean === "supervised") {
    return "approval-required";
  }
  if (clean === "auto accept edits" || clean === "accept edits") {
    return "auto-accept-edits";
  }
  if (clean === "auto" || clean === "automatic") {
    return "auto";
  }
  if (clean === "full access" || clean === "full" || clean === "yolo" || clean === "bypass") {
    return "full-access";
  }
  return null;
}

/** Converts a base64 data URL into a browser File ready for composer draft staging. */
export function dataUrlToImageFile(dataUrl: string, name: string, mimeType: string): File {
  const commaIndex = dataUrl.indexOf(",");
  let resolvedMime = mimeType.trim();
  let base64 = dataUrl.trim();

  if (commaIndex !== -1) {
    const header = dataUrl.slice(0, commaIndex);
    base64 = dataUrl.slice(commaIndex + 1);
    if (!resolvedMime) {
      const mimeMatch = /^data:([^;,]+)/i.exec(header);
      if (mimeMatch?.[1]) {
        resolvedMime = mimeMatch[1].trim();
      }
    }
  }

  if (!resolvedMime) {
    resolvedMime = "image/png";
  }

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new File([bytes], name.trim() || "screenshot.png", { type: resolvedMime });
}
