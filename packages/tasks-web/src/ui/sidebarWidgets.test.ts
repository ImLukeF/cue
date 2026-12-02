import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_SIDEBAR_WIDGETS,
  isDefaultSidebarWidgets,
  parseSidebarWidgets,
  readSidebarWidgets,
  resetSidebarWidgets,
  SIDEBAR_WIDGETS_STORAGE_KEY,
  subscribeSidebarWidgets,
  toggleSidebarWidget,
  writeSidebarWidgets,
} from "./sidebarWidgets.ts";

function withMockBrowserWindow(
  run: (ctx: { readonly storage: Map<string, string>; readonly target: EventTarget }) => void,
): void {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };

  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  try {
    resetSidebarWidgets();
    run({ storage, target });
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "window", previous);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}

describe("sidebarWidgets", () => {
  it("defaults Schedules off and core activity widgets on", () => {
    withMockBrowserWindow(() => {
      expect(DEFAULT_SIDEBAR_WIDGETS).toEqual({
        needsYou: true,
        working: true,
        recent: true,
        schedules: false,
      });
      expect(readSidebarWidgets()).toEqual(DEFAULT_SIDEBAR_WIDGETS);
      expect(isDefaultSidebarWidgets(readSidebarWidgets())).toBe(true);
    });
  });

  it("parses partial and invalid JSON safely", () => {
    expect(parseSidebarWidgets(null)).toEqual(DEFAULT_SIDEBAR_WIDGETS);
    expect(parseSidebarWidgets("not-json")).toEqual(DEFAULT_SIDEBAR_WIDGETS);
    expect(parseSidebarWidgets('{"schedules":true,"recent":"bad"}')).toEqual({
      needsYou: true,
      working: true,
      recent: true,
      schedules: true,
    });
  });

  it("toggles, persists, notifies subscribers, and resets cleanly", () => {
    withMockBrowserWindow(({ storage }) => {
      const listener = vi.fn();
      const unsubscribe = subscribeSidebarWidgets(listener);

      const enabledSchedules = toggleSidebarWidget("schedules");
      expect(enabledSchedules.schedules).toBe(true);
      expect(readSidebarWidgets().schedules).toBe(true);
      expect(storage.get(SIDEBAR_WIDGETS_STORAGE_KEY)).toBeDefined();
      expect(listener).toHaveBeenCalledTimes(1);

      const hiddenRecent = toggleSidebarWidget("recent");
      expect(hiddenRecent.recent).toBe(false);
      expect(isDefaultSidebarWidgets(hiddenRecent)).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);

      writeSidebarWidgets(DEFAULT_SIDEBAR_WIDGETS);
      expect(storage.has(SIDEBAR_WIDGETS_STORAGE_KEY)).toBe(false);
      expect(readSidebarWidgets()).toEqual(DEFAULT_SIDEBAR_WIDGETS);
      expect(listener).toHaveBeenCalledTimes(3);

      unsubscribe();
      toggleSidebarWidget("working");
      expect(listener).toHaveBeenCalledTimes(3);
    });
  });
});
