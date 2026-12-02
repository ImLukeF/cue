import type { TaskAutomationStatus } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it } from "vite-plus/test";

import {
  automationBelongsToBot,
  automationsForBot,
  botAutomationCounts,
  type BotAutomationTarget,
} from "./botAutomations.ts";

interface TestAutomation {
  readonly id: string;
  readonly projectId: string;
  readonly status: TaskAutomationStatus;
  readonly template: { readonly tags: ReadonlyArray<string> };
}

const automation = (
  id: string,
  options: {
    readonly projectId?: string;
    readonly status?: TaskAutomationStatus;
    readonly tags?: ReadonlyArray<string>;
  } = {},
): TestAutomation => ({
  id,
  projectId: options.projectId ?? "project-a",
  status: options.status ?? "enabled",
  template: { tags: options.tags ?? [] },
});

const bot = (overrides: Partial<BotAutomationTarget> = {}): BotAutomationTarget => ({
  id: "bot:watcher",
  projectId: null,
  startTags: ["bot:bot:watcher"],
  ...overrides,
});

describe("botAutomations", () => {
  it("matches automations tagged with bot:<id> even when startTags is empty", () => {
    const target = bot({ startTags: [] });
    const match = automation("a1", { tags: ["bot:bot:watcher"] });
    const other = automation("a2", { tags: ["bot:bot:other"] });

    expect(automationBelongsToBot(match, target)).toBe(true);
    expect(automationBelongsToBot(other, target)).toBe(false);
  });

  it("matches automations whose template tags overlap with bot.startTags", () => {
    const target = bot({ id: "release-agent", startTags: ["release-watch", "ops"] });
    const overlap = automation("a1", { tags: ["nightly", "release-watch"] });
    const miss = automation("a2", { tags: ["nightly", "triage"] });

    expect(automationBelongsToBot(overlap, target)).toBe(true);
    expect(automationBelongsToBot(miss, target)).toBe(false);
  });

  it("does not match automations without tags", () => {
    const target = bot();
    expect(automationBelongsToBot(automation("a1", { tags: [] }), target)).toBe(false);
  });

  it("matches across projects when bot.projectId is null", () => {
    const target = bot({ projectId: null });
    const list = [
      automation("in-a", { projectId: "project-a", tags: ["bot:bot:watcher"] }),
      automation("in-b", { projectId: "project-b", tags: ["bot:bot:watcher"] }),
      automation("unrelated", { projectId: "project-a", tags: ["other"] }),
    ];

    expect(automationsForBot(list, target).map((item) => item.id)).toEqual(["in-a", "in-b"]);
  });

  it("restricts matches to bot.projectId when projectId is set", () => {
    const target = bot({ projectId: "project-a" });
    const list = [
      automation("same-project", { projectId: "project-a", tags: ["bot:bot:watcher"] }),
      automation("other-project", { projectId: "project-b", tags: ["bot:bot:watcher"] }),
    ];

    expect(automationsForBot(list, target).map((item) => item.id)).toEqual(["same-project"]);
  });

  it("preserves automation order", () => {
    const target = bot({ startTags: ["triage"] });
    const list = [
      automation("third", { tags: ["triage"] }),
      automation("first", { tags: ["bot:bot:watcher"] }),
      automation("skip", { tags: ["other"] }),
      automation("second", { tags: ["triage", "bot:bot:watcher"] }),
    ];

    expect(automationsForBot(list, target).map((item) => item.id)).toEqual([
      "third",
      "first",
      "second",
    ]);
  });

  it("counts draft, enabled, and disabled automations for a bot", () => {
    const target = bot({ projectId: "project-a" });
    const list = [
      automation("d1", { projectId: "project-a", status: "draft", tags: ["bot:bot:watcher"] }),
      automation("d2", { projectId: "project-a", status: "draft", tags: ["bot:bot:watcher"] }),
      automation("e1", { projectId: "project-a", status: "enabled", tags: ["bot:bot:watcher"] }),
      automation("p1", { projectId: "project-a", status: "disabled", tags: ["bot:bot:watcher"] }),
      automation("other-project", {
        projectId: "project-b",
        status: "draft",
        tags: ["bot:bot:watcher"],
      }),
      automation("other-bot", { projectId: "project-a", status: "draft", tags: ["bot:other"] }),
    ];

    expect(botAutomationCounts(list, target)).toEqual({
      total: 4,
      enabled: 1,
      draft: 2,
      disabled: 1,
    });
  });
});
