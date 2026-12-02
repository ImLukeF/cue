import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TrimmedNonEmptyString,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../../../apps/web/src/providerInstances.ts";
import {
  dataUrlToImageFile,
  findMatchingModel,
  findMatchingPlanTask,
  findMatchingProject,
  findMatchingVoice,
  isActivePlanTask,
  normalizeApprovalDecision,
  normalizeInteractionMode,
  normalizeRuntimeMode,
  resolveSettingsRoute,
} from "./cueBotTools.ts";

function makeModel(
  overrides: Partial<ServerProviderModel> & Pick<ServerProviderModel, "slug" | "name">,
): ServerProviderModel {
  return {
    isCustom: false,
    capabilities: null,
    ...overrides,
  };
}

function makeProvider(
  overrides: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "driver" | "models">,
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-28T00:00:00.000Z",
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("findMatchingProject", () => {
  const env = EnvironmentId.make("env-1");
  const projects = [
    {
      id: ProjectId.make("p-1"),
      environmentId: env,
      title: "Cue",
      workspaceRoot: "/Users/luke/Development/cue",
    },
    {
      id: ProjectId.make("p-2"),
      environmentId: env,
      title: "Parley Mobile",
      workspaceRoot: "/Users/luke/Development/parley-app",
    },
    {
      id: ProjectId.make("p-3"),
      environmentId: env,
      title: "Personal Website",
      workspaceRoot: "/Users/luke/Development/luke-dot-com",
    },
  ];

  it("matches by exact title, prefix, folder basename, and token overlap", () => {
    expect(findMatchingProject(projects, "Cue")?.id).toBe("p-1");
    expect(findMatchingProject(projects, "parley")?.id).toBe("p-2");
    expect(findMatchingProject(projects, "parley-app")?.id).toBe("p-2");
    expect(findMatchingProject(projects, "luke dot com")?.id).toBe("p-3");
    expect(findMatchingProject(projects, "website")?.id).toBe("p-3");
  });

  it("returns null for empty or unmatched queries", () => {
    expect(findMatchingProject(projects, "")).toBeNull();
    expect(findMatchingProject(projects, "nonexistent repo")).toBeNull();
  });
});

describe("findMatchingModel", () => {
  const providers: ServerProvider[] = [
    makeProvider({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Code",
      models: [
        makeModel({
          slug: TrimmedNonEmptyString.make("claude-opus-4-1"),
          name: TrimmedNonEmptyString.make("Claude Opus 4.1"),
          isLegacy: true,
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("claude-opus-4-6"),
          name: TrimmedNonEmptyString.make("Claude Opus 4.6"),
          aliases: [TrimmedNonEmptyString.make("opus")],
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("claude-sonnet-4-6"),
          name: TrimmedNonEmptyString.make("Claude Sonnet 4.6"),
          isDefault: true,
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("claude-haiku-4-5"),
          name: TrimmedNonEmptyString.make("Claude Haiku 4.5"),
        }),
      ],
    }),
    makeProvider({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      models: [
        makeModel({
          slug: TrimmedNonEmptyString.make("gpt-5.3-codex"),
          name: TrimmedNonEmptyString.make("GPT-5.3 Codex"),
          isDefault: true,
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("gpt-5.4"),
          name: TrimmedNonEmptyString.make("GPT-5.4"),
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("o3"),
          name: TrimmedNonEmptyString.make("o3"),
        }),
      ],
    }),
    makeProvider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      models: [
        makeModel({
          slug: TrimmedNonEmptyString.make("gemini-2.5-pro"),
          name: TrimmedNonEmptyString.make("Gemini 2.5 Pro"),
          isDefault: true,
        }),
        makeModel({
          slug: TrimmedNonEmptyString.make("gemini-2.5-flash"),
          name: TrimmedNonEmptyString.make("Gemini 2.5 Flash"),
        }),
      ],
    }),
    makeProvider({
      instanceId: ProviderInstanceId.make("claude-broken"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Broken Claude",
      status: "error",
      auth: { status: "unauthenticated" },
      models: [
        makeModel({
          slug: TrimmedNonEmptyString.make("claude-opus-9-9"),
          name: TrimmedNonEmptyString.make("Claude Opus 9.9"),
        }),
      ],
    }),
  ];
  const entries = deriveProviderInstanceEntries(providers);

  it("resolves common spoken aliases to latest runnable non-legacy models", () => {
    expect(findMatchingModel(entries, "opus")).toEqual({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      modelSlug: "claude-opus-4-6",
      displayName: "Claude Opus 4.6",
      providerName: "Claude Code",
    });
    expect(findMatchingModel(entries, "sonnet")?.modelSlug).toBe("claude-sonnet-4-6");
    expect(findMatchingModel(entries, "haiku")?.modelSlug).toBe("claude-haiku-4-5");
    expect(findMatchingModel(entries, "gemini")?.modelSlug).toBe("gemini-2.5-pro");
    expect(findMatchingModel(entries, "gemini pro")?.modelSlug).toBe("gemini-2.5-pro");
    expect(findMatchingModel(entries, "gemini flash")?.modelSlug).toBe("gemini-2.5-flash");
    expect(findMatchingModel(entries, "codex")?.modelSlug).toBe("gpt-5.3-codex");
    expect(findMatchingModel(entries, "gpt 5")?.modelSlug).toBe("gpt-5.4");
    expect(findMatchingModel(entries, "o3")?.modelSlug).toBe("o3");
  });

  it("prefers healthy instances over degraded runnable instances", () => {
    const mixed = deriveProviderInstanceEntries([
      makeProvider({
        instanceId: ProviderInstanceId.make("claude-warning"),
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude Warning",
        status: "warning",
        models: [
          makeModel({
            slug: TrimmedNonEmptyString.make("claude-opus-4-6"),
            name: TrimmedNonEmptyString.make("Claude Opus 4.6"),
          }),
        ],
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude Healthy",
        status: "ready",
        models: [
          makeModel({
            slug: TrimmedNonEmptyString.make("claude-opus-4-6"),
            name: TrimmedNonEmptyString.make("Claude Opus 4.6"),
          }),
        ],
      }),
    ]);

    expect(findMatchingModel(mixed, "opus")?.instanceId).toBe(
      ProviderInstanceId.make("claudeAgent"),
    );
  });

  it("supports exact slugs and returns null when unmatched", () => {
    expect(findMatchingModel(entries, "claude-opus-4-1")?.modelSlug).toBe("claude-opus-4-1");
    expect(findMatchingModel(entries, "totally-unknown-model")).toBeNull();
    expect(findMatchingModel(entries, "   ")).toBeNull();
  });
});

describe("resolveSettingsRoute", () => {
  it("maps spoken settings names and defaults omitted section to general", () => {
    expect(resolveSettingsRoute(undefined)).toBe("/settings/general");
    expect(resolveSettingsRoute(null)).toBe("/settings/general");
    expect(resolveSettingsRoute("  ")).toBe("/settings/general");
    expect(resolveSettingsRoute("voice")).toBe("/settings/voice");
    expect(resolveSettingsRoute("audio")).toBe("/settings/voice");
    expect(resolveSettingsRoute("TTS settings")).toBe("/settings/voice");
    expect(resolveSettingsRoute("appearance")).toBe("/settings/appearance");
    expect(resolveSettingsRoute("theme")).toBe("/settings/appearance");
    expect(resolveSettingsRoute("dark mode")).toBe("/settings/appearance");
    expect(resolveSettingsRoute("providers")).toBe("/settings/providers");
    expect(resolveSettingsRoute("models")).toBe("/settings/providers");
    expect(resolveSettingsRoute("general")).toBe("/settings/general");
    expect(resolveSettingsRoute("chat")).toBe("/settings/chat");
    expect(resolveSettingsRoute("diffs")).toBe("/settings/diffs");
    expect(resolveSettingsRoute("keybindings")).toBe("/settings/keybindings");
    expect(resolveSettingsRoute("shortcuts")).toBe("/settings/keybindings");
    expect(resolveSettingsRoute("threads")).toBe("/settings/threads");
    expect(resolveSettingsRoute("browser")).toBe("/settings/browser");
    expect(resolveSettingsRoute("devices")).toBe("/settings/devices");
    expect(resolveSettingsRoute("scheduled tasks")).toBe("/settings/scheduled-tasks");
    expect(resolveSettingsRoute("projects")).toBe("/settings/projects");
    expect(resolveSettingsRoute("source control")).toBe("/settings/source-control");
    expect(resolveSettingsRoute("git")).toBe("/settings/source-control");
    expect(resolveSettingsRoute("worktrees")).toBe("/settings/worktrees");
    expect(resolveSettingsRoute("connections")).toBe("/settings/connections");
    expect(resolveSettingsRoute("access")).toBe("/settings/access");
    expect(resolveSettingsRoute("secrets")).toBe("/settings/secrets");
    expect(resolveSettingsRoute("maintenance")).toBe("/settings/maintenance");
    expect(resolveSettingsRoute("labs")).toBe("/settings/labs");
    expect(resolveSettingsRoute("about")).toBe("/settings/about");
    expect(resolveSettingsRoute("archived")).toBe("/settings/archived");
    expect(resolveSettingsRoute("instructions")).toBe("/settings/instructions");
  });

  it("returns null for unrecognized settings sections", () => {
    expect(resolveSettingsRoute("quantum toaster")).toBeNull();
  });
});

describe("isActivePlanTask and findMatchingPlanTask", () => {
  const tasks = [
    {
      id: "task-1",
      title: "Add merge keyboard shortcut",
      description: "Bind Cmd+Shift+M to merge to main",
      status: "Backlog",
      tags: ["plan"],
    },
    {
      id: "task-2",
      title: "Polish dark mode contrast",
      description: "Adjust sidebar muted text",
      status: "Todo",
      tags: ["Plan"],
    },
    {
      id: "task-3",
      title: "Already finished shortcut",
      description: "",
      status: "Done",
      tags: ["plan"],
    },
    {
      id: "task-4",
      title: "Cancelled item",
      description: "",
      status: "Cancelled",
      tags: ["plan"],
    },
    {
      id: "task-5",
      title: "Unrelated worker task",
      description: "",
      status: "In Progress",
      tags: ["backend"],
    },
  ];

  it("identifies active Plan items matching SimplePlanView logic", () => {
    expect(isActivePlanTask(tasks[0]!)).toBe(true);
    expect(isActivePlanTask(tasks[1]!)).toBe(true);
    expect(isActivePlanTask(tasks[2]!)).toBe(false);
    expect(isActivePlanTask(tasks[3]!)).toBe(false);
    expect(isActivePlanTask(tasks[4]!)).toBe(false);
  });

  it("fuzzy-matches only active Plan tasks by title or description", () => {
    expect(findMatchingPlanTask(tasks, "merge shortcut")?.id).toBe("task-1");
    expect(findMatchingPlanTask(tasks, "sidebar muted text")?.id).toBe("task-2");
    expect(findMatchingPlanTask(tasks, "Already finished shortcut")).toBeNull();
    expect(findMatchingPlanTask(tasks, "Unrelated worker task")).toBeNull();
    expect(findMatchingPlanTask(tasks, "nonexistent")).toBeNull();
  });
});

describe("findMatchingVoice", () => {
  const voices = [
    {
      id: TrimmedNonEmptyString.make("v-rachel"),
      name: TrimmedNonEmptyString.make("Rachel"),
      label: "Warm American female",
    },
    {
      id: TrimmedNonEmptyString.make("v-adam"),
      name: TrimmedNonEmptyString.make("Adam"),
      label: "Deep narrative male",
    },
    {
      id: TrimmedNonEmptyString.make("v-charlie"),
      name: TrimmedNonEmptyString.make("Charlie"),
      label: "Casual Australian male",
    },
  ];

  it("matches by exact name, prefix, id, label, and token overlap", () => {
    expect(findMatchingVoice(voices, "Rachel")?.id).toBe("v-rachel");
    expect(findMatchingVoice(voices, "char")?.id).toBe("v-charlie");
    expect(findMatchingVoice(voices, "v-adam")?.id).toBe("v-adam");
    expect(findMatchingVoice(voices, "Australian")?.id).toBe("v-charlie");
    expect(findMatchingVoice(voices, "unknown voice")).toBeNull();
  });
});

describe("normalizeApprovalDecision and mode helpers", () => {
  it("normalizes approval decisions cleanly", () => {
    expect(normalizeApprovalDecision("accept")).toBe("accept");
    expect(normalizeApprovalDecision("yes")).toBe("accept");
    expect(normalizeApprovalDecision("approve")).toBe("accept");
    expect(normalizeApprovalDecision("accept_session")).toBe("acceptForSession");
    expect(normalizeApprovalDecision("session")).toBe("acceptForSession");
    expect(normalizeApprovalDecision("always")).toBe("acceptForSession");
    expect(normalizeApprovalDecision("decline")).toBe("decline");
    expect(normalizeApprovalDecision("deny")).toBe("decline");
    expect(normalizeApprovalDecision("reject")).toBe("decline");
    expect(normalizeApprovalDecision("no")).toBe("decline");
    expect(normalizeApprovalDecision("maybe")).toBeNull();
    expect(normalizeApprovalDecision(null)).toBeNull();
  });

  it("normalizes interaction and runtime modes", () => {
    expect(normalizeInteractionMode("plan")).toBe("plan");
    expect(normalizeInteractionMode("default")).toBe("default");
    expect(normalizeInteractionMode("other")).toBeNull();

    expect(normalizeRuntimeMode("approval-required")).toBe("approval-required");
    expect(normalizeRuntimeMode("auto-accept-edits")).toBe("auto-accept-edits");
    expect(normalizeRuntimeMode("auto")).toBe("auto");
    expect(normalizeRuntimeMode("full-access")).toBe("full-access");
    expect(normalizeRuntimeMode("invalid")).toBeNull();
  });
});

describe("dataUrlToImageFile", () => {
  it("converts a base64 data URL into a File with expected metadata and bytes", async () => {
    const sampleBase64 = btoa("hello-png");
    const file = dataUrlToImageFile(
      `data:image/png;base64,${sampleBase64}`,
      "Screenshot 2026.png",
      "image/png",
    );
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("Screenshot 2026.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(9);
    expect(await file.text()).toBe("hello-png");
  });
});
