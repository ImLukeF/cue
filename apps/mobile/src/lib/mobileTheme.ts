import {
  BUILT_IN_THEMES,
  T3_CHAT_THEME,
  T3_CODE_LIGHT_THEME_COLORS,
  T3_CODE_DARK_THEME_COLORS,
  getThemeColorsForAppearance,
  type MobileThemeId as SharedMobileThemeId,
  type ThemeColors,
} from "@t3tools/shared/themePalettes";
import {
  DEFAULT_MOBILE_THEME_ID,
  createMobileThemeVariables,
  flattenThemeColor,
  themeColorWithAlpha,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "@t3tools/shared/mobileTheme";

export {
  DEFAULT_MOBILE_THEME_ID,
  MOBILE_THEME_IDS,
  createMobileThemePairPatch,
  createMobileThemeSelectionPatch,
  createMobileThemeVariables,
  flattenThemeColor,
  getMobileThemePreviewColors,
  isDarkThemeColor,
  nativeColors,
  normalizeMobileThemeMode,
  resolveMobileThemeIds,
  themeAccentWithContrast,
  themeColorContrastRatio,
  themeColorToNativeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
  type MobileThemeVariable,
  type MobileThemeVariables,
} from "@t3tools/shared/mobileTheme";

export const MOBILE_THEME_OPTIONS: ReadonlyArray<{
  readonly id: MobileThemeId;
  readonly label: string;
}> = [
  { id: DEFAULT_MOBILE_THEME_ID, label: "Cue" },
  { id: "material-you", label: "Material You" },
  ...BUILT_IN_THEMES.map((theme) => ({ id: theme.id as MobileThemeId, label: theme.label })),
];

const DEFAULT_DARK_OLED_OVERRIDES = {
  canvas: "#000000",
  chrome: "#000000",
  toolbar: "#000000",
  terminalBackground: "#000000",
  surface: "#111113",
  surfaceRaised: "#141416",
  surfaceOverlay: "#141416",
  border: "#1f1f23",
  sidebarRowActive: "#1c1c1e",
  sidebarRowSelected: "#1c1c1e",
  messageSurface: "#1c1c1e",
  messageForeground: "#f5f5f7",
  messageAction: "#ffffff",
  messageActionForeground: "#000000",
  messageActionHover: "#e5e5ea",
  accent: "#ffffff",
  accentForeground: "#000000",
  focus: "#ffffff",
} as const;

export function getMobileThemeColors(
  themeId: SharedMobileThemeId,
  appearance: MobileThemeAppearance,
): ThemeColors {
  if (themeId === DEFAULT_MOBILE_THEME_ID) {
    return appearance === "dark"
      ? { ...T3_CODE_DARK_THEME_COLORS, ...DEFAULT_DARK_OLED_OVERRIDES }
      : T3_CODE_LIGHT_THEME_COLORS;
  }
  const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === themeId) ?? T3_CHAT_THEME;
  return getThemeColorsForAppearance(theme, appearance) ?? theme.colors;
}

export function getMobileThemeVariables(
  themeId: SharedMobileThemeId,
  appearance: MobileThemeAppearance,
  overrides: Partial<MobileThemeVariables> | null = null,
): MobileThemeVariables {
  const colors = getMobileThemeColors(themeId, appearance);
  const groupedCard =
    themeId === DEFAULT_MOBILE_THEME_ID
      ? appearance === "light"
        ? colors.toolbarControlHover
        : colors.sidebarRowActive
      : themeId === "t3-chat"
        ? appearance === "light"
          ? colors.toolbarControl
          : colors.surface
        : colors.muted;
  const mobileColors =
    themeId === DEFAULT_MOBILE_THEME_ID
      ? {
          ...colors,
          messageSurface: flattenThemeColor(
            themeColorWithAlpha(
              appearance === "dark" ? colors.sidebarRowActive : colors.border,
              0.3,
            ),
            colors.messageSurface,
          ),
        }
      : colors;
  const baseVariables = createMobileThemeVariables(
    mobileColors,
    appearance,
    groupedCard,
    themeId === "t3-chat" && appearance === "dark"
      ? [colors.messageActionForeground, colors.messageAction]
      : themeId !== DEFAULT_MOBILE_THEME_ID && themeId !== "t3-chat"
        ? [colors.messageAction, colors.messageActionForeground]
        : undefined,
  );

  return overrides ? ({ ...baseVariables, ...overrides } as MobileThemeVariables) : baseVariables;
}
