import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_NAVIGATION_TAB_CAPACITY,
  effectiveHiddenNavigationTabs,
  navigationCustomizationAvailable,
  overflowNavigationTabs,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("shows threads, studios, and the shared PR/issues slot by default, overflowing usage to Settings", () => {
    const hidden = effectiveHiddenNavigationTabs([], "threads", undefined);
    expect(DEFAULT_NAVIGATION_TAB_CAPACITY).toBe(3);
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(visibleNavigationTabs(undefined, hidden)).toEqual([
      "threads",
      "studios",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(undefined, hidden)).toEqual(["usage"]);
    expect(selectedNavigationTab(undefined, "studios", false, hidden)).toBe("studios");
    expect(selectedNavigationTab(undefined, "usage", false, hidden)).toBe("settings");
  });

  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "studios", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "studios",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(undefined, activeHidden)).toEqual(["usage"]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "studios", "usage"]);
    const issuesHolder = effectiveHiddenNavigationTabs([], "threads", "issues");
    expect(visibleNavigationTabs(undefined, issuesHolder)).toEqual([
      "threads",
      "studios",
      "issues",
    ]);
    expect(overflowNavigationTabs(undefined, issuesHolder)).toEqual(["usage"]);
  });
});
