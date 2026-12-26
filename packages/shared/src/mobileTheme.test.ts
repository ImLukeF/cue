import { describe, expect, it } from "vite-plus/test";
import {
  CUE_THEME,
  MOBILE_OLED_THEME_ID,
  MOBILE_THEME_IDS as SHARED_MOBILE_THEME_IDS,
  UNPUBLISHABLE_THEME_IDS,
} from "./themePalettes.ts";
import {
  DEFAULT_MOBILE_THEME_ID,
  MOBILE_THEME_OPTIONS,
  getMobileThemeColors,
  getMobileThemePreviewColors,
  getMobileThemeVariables,
  nativeColors,
  resolveMobileThemeIds,
  themeColorContrastRatio,
  themeColorWithAlpha,
} from "./mobileTheme.ts";

const NATIVE_COLOR_PATTERN = /^(?:#[\da-f]{6}|rgba?\([^)]+\))$/i;

describe("mobileTheme", () => {
  it("lists OLED Black immediately after Cue and before Material You", () => {
    expect(MOBILE_THEME_OPTIONS.slice(0, 3)).toEqual([
      { id: DEFAULT_MOBILE_THEME_ID, label: "Cue" },
      { id: MOBILE_OLED_THEME_ID, label: "OLED Black" },
      { id: "material-you", label: "Material You" },
    ]);
    expect(UNPUBLISHABLE_THEME_IDS.has(MOBILE_OLED_THEME_ID)).toBe(true);
    expect(resolveMobileThemeIds({ themeId: MOBILE_OLED_THEME_ID })).toEqual({
      light: MOBILE_OLED_THEME_ID,
      dark: MOBILE_OLED_THEME_ID,
    });
  });

  it("uses Cue Warm Linen and Velvet Charcoal palettes for the default mobile theme", () => {
    const light = getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, "light");
    const dark = getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, "dark");

    expect(light).toEqual(nativeColors(CUE_THEME.colors));
    expect(dark).toEqual(nativeColors(CUE_THEME.variants!.dark!));
    expect(light.canvas).toBe("#f3f0e9");
    expect(light.accent).toBe("#17604c");
    expect(dark.canvas).toBe("#1c1e22");
    expect(dark.accent).toBe("#74b8a1");
  });

  it("uses true black OLED colors in dark mode and Warm Linen fallback in light mode", () => {
    const dark = getMobileThemeColors(MOBILE_OLED_THEME_ID, "dark");
    const light = getMobileThemeColors(MOBILE_OLED_THEME_ID, "light");

    expect(dark.canvas).toBe("#000000");
    expect(dark.chrome).toBe("#000000");
    expect(dark.toolbar).toBe("#000000");
    expect(dark.terminalBackground).toBe("#000000");
    expect(dark.surface).toBe("#111114");
    expect(dark.surfaceRaised).toBe("#18181c");
    expect(dark.border).toBe("#222228");
    expect(dark.text).toBe("#f5f5f7");
    expect(dark.textMuted).toBe("#8e8e96");
    expect(dark.accent).toBe("#74b8a1");
    expect(dark.accentForeground).toBe("#0c1411");
    expect(dark.messageSurface).toBe("#16231f");

    expect(light).toEqual(nativeColors(CUE_THEME.colors));
  });

  it("returns Cue and OLED Black preview colors as native sRGB hex", () => {
    expect(getMobileThemePreviewColors(DEFAULT_MOBILE_THEME_ID, "light")).toEqual({
      canvas: "#f3f0e9",
      accent: "#17604c",
      messageAction: "#17604c",
    });
    expect(getMobileThemePreviewColors(DEFAULT_MOBILE_THEME_ID, "dark")).toEqual({
      canvas: "#1c1e22",
      accent: "#74b8a1",
      messageAction: "#74b8a1",
    });
    expect(getMobileThemePreviewColors(MOBILE_OLED_THEME_ID, "dark")).toEqual({
      canvas: "#000000",
      accent: "#74b8a1",
      messageAction: "#74b8a1",
    });
    expect(getMobileThemePreviewColors(MOBILE_OLED_THEME_ID, "light")).toEqual({
      canvas: "#f3f0e9",
      accent: "#17604c",
      messageAction: "#17604c",
    });
  });

  it.each(SHARED_MOBILE_THEME_IDS)(
    "emits native sRGB values and readable contrast for %s",
    (themeId) => {
      for (const appearance of ["light", "dark"] as const) {
        const colors = getMobileThemeColors(themeId, appearance);
        for (const [role, value] of Object.entries(colors)) {
          expect(value, `${themeId} ${appearance} ${role}`).toMatch(NATIVE_COLOR_PATTERN);
          expect(value, `${themeId} ${appearance} ${role}`).not.toContain("oklch(");
        }

        const variables = getMobileThemeVariables(themeId, appearance);
        for (const [name, value] of Object.entries(variables)) {
          expect(value, `${themeId} ${appearance} ${name}`).toMatch(NATIVE_COLOR_PATTERN);
          expect(value, `${themeId} ${appearance} ${name}`).not.toContain("oklch(");
        }

        expect(
          themeColorContrastRatio(
            variables["--color-grouped-card"],
            variables["--color-sheet-solid"],
          ),
          `${themeId} ${appearance}: grouped card on sheet`,
        ).toBeGreaterThanOrEqual(1.025);

        for (const [foreground, surface] of [
          ["--color-foreground", "--color-screen"],
          ["--color-foreground", "--color-grouped-card"],
          ["--color-foreground-muted", "--color-grouped-card"],
          ["--color-primary-foreground", "--color-primary"],
          ["--color-prominent-action-foreground", "--color-prominent-action"],
          ["--color-user-bubble-foreground", "--color-user-bubble"],
          ["--color-drawer-foreground", "--color-drawer"],
          ["--color-thread-selected-foreground", "--color-thread-selected"],
        ] as const) {
          expect(
            themeColorContrastRatio(variables[foreground], variables[surface]),
            `${themeId} ${appearance}: ${foreground} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );
});

describe("themeColorWithAlpha", () => {
  it.each([
    ["#ff8000", "rgba(255, 128, 0, 0.5)"],
    ["#FF8000", "rgba(255, 128, 0, 0.5)"],
    // An opacity the colour already has is replaced, not multiplied.
    ["#ff800033", "rgba(255, 128, 0, 0.5)"],
    ["#f80", "rgba(255, 136, 0, 0.5)"],
    ["#f803", "rgba(255, 136, 0, 0.5)"],
    ["rgb(255, 128, 0)", "rgba(255, 128, 0, 0.5)"],
    ["rgba(255, 128, 0, 0.2)", "rgba(255, 128, 0, 0.5)"],
    ["rgb(255 128 0)", "rgba(255, 128, 0, 0.5)"],
    ["rgb(255 128 0 / 20%)", "rgba(255, 128, 0, 0.5)"],
    ["rgb(100%, 50%, 0%)", "rgba(255, 128, 0, 0.5)"],
    ["tomato", "rgba(255, 99, 71, 0.5)"],
    ["Tomato", "rgba(255, 99, 71, 0.5)"],
    [" #ff8000 ", "rgba(255, 128, 0, 0.5)"],
    ["oklch(1 0 0)", "rgba(255, 255, 255, 0.5)"],
    ["oklch(1 0 0 / 0.3)", "rgba(255, 255, 255, 0.5)"],
  ])("gives %s at half opacity as %s", (color, expected) => {
    expect(themeColorWithAlpha(color, 0.5)).toBe(expected);
  });

  it("returns a colour it cannot read unchanged, never an invalid string", () => {
    expect(themeColorWithAlpha("transparent", 0.5)).toBe("transparent");
    expect(themeColorWithAlpha("hsl(30 100% 50%)", 0.5)).toBe("hsl(30 100% 50%)");
  });

  it("keeps the exact opacity of a two-digit hex alpha", () => {
    const tinted = themeColorWithAlpha("#336699", 0x26 / 255);
    const alpha = Number(/, ([\d.]+)\)$/.exec(tinted)?.[1]);
    expect(Math.round(alpha * 255)).toBe(0x26);
  });
});
