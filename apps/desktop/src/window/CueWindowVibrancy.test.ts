import { describe, expect, it } from "vite-plus/test";

import {
  cueWindowBackgroundColor,
  cueWindowVibrancyOptions,
} from "./CueWindowVibrancy.ts";

describe("Cue window vibrancy", () => {
  it("creates the macOS window transparent over the active sidebar material", () => {
    expect(cueWindowVibrancyOptions("darwin")).toEqual({
      backgroundColor: "#00000000",
      transparent: true,
      vibrancy: "sidebar",
      visualEffectState: "active",
    });
    expect(cueWindowBackgroundColor("darwin", "#fefefe")).toBe("#00000000");
  });

  it("leaves the opaque window on every other platform", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(cueWindowVibrancyOptions(platform)).toBeNull();
      expect(cueWindowBackgroundColor(platform, "#131313")).toBe("#131313");
    }
  });
});
