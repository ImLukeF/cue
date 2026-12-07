import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import {
  TaskAgentId,
  TaskAutomationId,
  type Bot,
  type TaskAutomationListItem,
  type TaskAutomationStatus,
} from "@t3tools/tasks-contracts/v1";
import { GTProvider } from "gt-react";
import { act, createElement } from "react";
import { create, type ReactTestInstance } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  automations: [] as TaskAutomationListItem[],
  status: "ready" as "loading" | "ready",
  error: null as string | null,
  setStatus: vi.fn(async (_id: string, _status: TaskAutomationStatus) => true),
  canReadAutomations: true,
  canMutateAutomations: true,
  navigate: vi.fn(),
  storeAutomationsView: vi.fn(),
  openAutomation: vi.fn(),
  openCreateAutomation: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useCanGoBack: () => false,
  useLocation: () => ({ search: {} }),
  useNavigate: () => harness.navigate,
}));

vi.mock("../../../../apps/web/src/extensionApi.ts", () => ({
  useExperimentalFeatureRpcPermission: () => harness.canMutateAutomations,
}));

vi.mock("../../../../apps/web/src/components/settings/settingsLayout.tsx", () => ({
  SettingsSection: ({
    title,
    titleAction,
    headerAction,
    children,
  }: {
    readonly title: string;
    readonly titleAction?: unknown;
    readonly headerAction?: unknown;
    readonly children?: unknown;
  }) =>
    createElement(
      "section",
      null,
      createElement("h2", null, title),
      titleAction as never,
      headerAction as never,
      children as never,
    ),
}));

vi.mock("../../../../apps/web/src/components/ui/tooltip.tsx", () => ({
  Tooltip: ({ children }: { readonly children?: unknown }) =>
    createElement("span", null, children as never),
  TooltipTrigger: ({
    render,
    children,
  }: {
    readonly render?: unknown;
    readonly children?: unknown;
  }) => (render ?? children ?? null) as never,
  TooltipPopup: ({ children }: { readonly children?: unknown }) =>
    createElement("span", null, children as never),
}));

vi.mock("../environmentApi.ts", () => ({
  readTasksWebClient: () => ({}),
  useTasksWebAccess: () => ({
    availability: "enabled",
    reason: "",
    canReadTasks: true,
    canMutateTasks: true,
    canReadAgents: true,
    canMutateAgents: true,
    canReadAutomations: harness.canReadAutomations,
    canMutateAutomations: harness.canMutateAutomations,
  }),
}));

vi.mock("../planner/data/hooks.ts", () => ({
  automationStoreFor: () => ({
    setStatus: harness.setStatus,
  }),
  useAutomations: () => ({
    automations: harness.automations,
    status: harness.status,
    error: harness.error,
  }),
}));

vi.mock("../planner/data/preferences.ts", () => ({
  storeAutomationsView: harness.storeAutomationsView,
}));

vi.mock("../planner/windows/windowStore.ts", () => ({
  windowStoreFor: () => ({
    openAutomation: harness.openAutomation,
    openCreateAutomation: harness.openCreateAutomation,
  }),
}));

import { BotSchedulesSection } from "./BotSchedulesSection.tsx";

const ENV_ID = EnvironmentId.make("env-local");
const PROJECT_ID = ProjectId.make("project-alpha");
const BOT_ID = TaskAgentId.make("bot:release-watcher");

function makeBot(): Bot {
  return {
    agent: {
      id: BOT_ID,
      projectId: null,
      name: "Release Watcher",
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [`bot:${BOT_ID}`],
      startRunStatuses: [],
      config: {
        role: "Personal assistant",
        modelSelection: { instanceId: ProviderInstanceId.make("default"), model: "gpt-5" },
        instructions: "Watch releases",
      },
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make("thread-bot-1"),
    projectId: PROJECT_ID,
    allowedProjectIds: [PROJECT_ID],
  };
}

function makeAutomation(
  id: string,
  name: string,
  status: TaskAutomationStatus,
  tags: ReadonlyArray<string>,
): TaskAutomationListItem {
  return {
    id: TaskAutomationId.make(id),
    projectId: PROJECT_ID,
    name,
    status,
    schedule: { cron: "0 9 * * 1-5", timezone: "UTC" },
    template: {
      title: name,
      description: "",
      status: "To Do",
      priority: null,
      tags: [...tags],
    },
    catchUpPolicy: "fire-once",
    skipIfOpen: true,
    createdBy: "bot",
    sourceThreadId: null,
    nextRunAt: status === "enabled" ? "2026-12-03T09:00:00.000Z" : null,
    lastFiredAt: null,
    lastFiredSlot: null,
    lastTaskId: null,
    lastError: null,
    failureCount: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map((child) => textOf(child)).join("");
}

afterEach(() => {
  harness.automations = [];
  harness.status = "ready";
  harness.error = null;
  harness.canReadAutomations = true;
  harness.canMutateAutomations = true;
  harness.setStatus.mockClear();
  harness.navigate.mockClear();
  harness.storeAutomationsView.mockClear();
  harness.openAutomation.mockClear();
  harness.openCreateAutomation.mockClear();
});

describe("BotSchedulesSection", () => {
  it("shows only this bot's schedules and lets you enable a draft or pause an enabled one", async () => {
    harness.automations = [
      makeAutomation("auto-draft", "Daily Release Check", "draft", [`bot:${BOT_ID}`]),
      makeAutomation("auto-enabled", "Weekly Digest", "enabled", [`bot:${BOT_ID}`]),
      makeAutomation("auto-other", "Other Bot Job", "draft", ["bot:other-bot"]),
    ];

    const view = await act(async () =>
      create(
        createElement(
          GTProvider,
          { locale: "en", translations: {} },
          createElement(BotSchedulesSection, { bot: makeBot(), environmentId: ENV_ID }),
        ),
      ),
    );

    const rows = view.root.findAll(
      (node) => typeof node.type === "string" && node.props["data-bot-schedule-id"] !== undefined,
    );
    expect(rows.map((row) => row.props["data-bot-schedule-id"])).toEqual([
      "auto-draft",
      "auto-enabled",
    ]);

    const fullText = textOf(view.root);
    expect(fullText).toContain("Daily Release Check");
    expect(fullText).toContain("Draft");
    expect(fullText).toContain("Weekly Digest");
    expect(fullText).toContain("Enabled");
    expect(fullText).not.toContain("Other Bot Job");

    const draftRow = rows[0]!;
    const enableButton = draftRow.findAllByType("button").find((btn) => textOf(btn) === "Enable");
    expect(enableButton).toBeDefined();

    await act(async () => {
      await enableButton!.props.onClick();
    });
    expect(harness.setStatus).toHaveBeenCalledWith("auto-draft", "enabled");

    const enabledRow = rows[1]!;
    const pauseButton = enabledRow.findAllByType("button").find((btn) => textOf(btn) === "Pause");
    expect(pauseButton).toBeDefined();

    await act(async () => {
      await pauseButton!.props.onClick();
    });
    expect(harness.setStatus).toHaveBeenCalledWith("auto-enabled", "disabled");

    view.unmount();
  });

  it("renders a quiet empty state and opens new automation creation", async () => {
    harness.automations = [
      makeAutomation("auto-other", "Other Bot Job", "enabled", ["bot:other-bot"]),
    ];

    const view = await act(async () =>
      create(
        createElement(
          GTProvider,
          { locale: "en", translations: {} },
          createElement(BotSchedulesSection, { bot: makeBot(), environmentId: ENV_ID }),
        ),
      ),
    );

    expect(textOf(view.root)).toContain("No schedules yet.");
    const newButton = view.root
      .findAllByType("button")
      .find((btn) => textOf(btn) === "New schedule");
    expect(newButton).toBeDefined();

    await act(async () => {
      newButton!.props.onClick();
    });
    expect(harness.storeAutomationsView).toHaveBeenCalledWith(ENV_ID);
    expect(harness.openCreateAutomation).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      tags: [`bot:${BOT_ID}`],
    });
    expect(harness.navigate).toHaveBeenCalledWith({ to: "/tasks", search: { view: "table" } });

    view.unmount();
  });
});
