import type { ThemeColors, ThemeDefinition } from "./themePalettes.ts";

type BrandPalette = Readonly<{
  canvas: string;
  sidebar: string;
  surface: string;
  raised: string;
  text: string;
  muted: string;
  border: string;
  input: string;
  rowHover: string;
  rowSelected: string;
  accent: string;
  accentForeground: string;
  accentHover: string;
  accentSurface: string;
  code: string;
  selection: string;
  dark: boolean;
}>;

function brandColors(p: BrandPalette): ThemeColors {
  return {
    canvas: p.canvas,
    chrome: p.canvas,
    toolbar: p.canvas,
    toolbarForeground: p.text,
    toolbarBorder: p.border,
    toolbarControl: p.surface,
    toolbarControlForeground: p.text,
    toolbarControlHover: p.rowHover,
    surface: p.surface,
    surfaceRaised: p.raised,
    surfaceOverlay: p.surface,
    text: p.text,
    textMuted: p.muted,
    border: p.border,
    input: p.input,
    focus: p.accent,
    accent: p.accent,
    accentForeground: p.accentForeground,
    secondary: p.raised,
    secondaryForeground: p.text,
    muted: p.raised,
    mutedForeground: p.muted,
    placeholder: p.muted,
    secondaryLabel: p.muted,
    iconMuted: p.muted,
    error: p.dark ? "#f87171" : "#dc2626",
    errorForeground: p.dark ? "#fca5a5" : "#b91c1c",
    errorSurface: p.dark ? "#2a1214" : "#fdecec",
    warning: p.dark ? "#f5b544" : "#d97706",
    warningForeground: p.dark ? "#fcd34d" : "#b45309",
    warningSurface: p.dark ? "#2e2412" : "#fbefd9",
    searchMatchBackground: p.dark ? "#8c6c1f" : "#ffde8b",
    searchMatchForeground: p.dark ? "#f5f5f5" : "#21180a",
    searchMatchActiveBackground: "#eea52b",
    searchMatchActiveForeground: "#21180a",
    update: p.accent,
    updateForeground: p.accent,
    updateSurface: p.accentSurface,
    accentSurface: p.accentSurface,
    accentSurfaceForeground: p.text,
    messageSurface: p.accentSurface,
    messageForeground: p.text,
    messageAction: p.accent,
    messageActionForeground: p.accentForeground,
    messageActionHover: p.accentHover,
    codeBackground: p.code,
    codeForeground: p.text,
    sidebar: p.sidebar,
    sidebarForeground: p.text,
    sidebarMutedForeground: p.muted,
    sidebarControlSurface: p.rowHover,
    sidebarRowHover: p.rowHover,
    sidebarRowActive: p.rowSelected,
    sidebarRowSelected: p.rowSelected,
    sidebarBorder: p.border,
    terminalBackground: p.canvas,
    terminalForeground: p.text,
    terminalCursor: p.accent,
    terminalSelection: p.selection,
    terminalScrollbar: p.input,
    terminalScrollbarHover: p.muted,
  };
}

const CUE_ELECTRIC_THEME: ThemeDefinition = {
  id: "cue-electric",
  label: "Cue Electric",
  appearance: "light",
  colors: brandColors({
    canvas: "#fafaff",
    sidebar: "#f0efff",
    surface: "#ffffff",
    raised: "#f5f4ff",
    text: "#14122b",
    muted: "#6e6a94",
    border: "#e2e0f7",
    input: "#d2cff0",
    rowHover: "#e8e5ff",
    rowSelected: "#e0dbff",
    accent: "#6b4eff",
    accentForeground: "#ffffff",
    accentHover: "#7d63ff",
    accentSurface: "#ebe7ff",
    code: "#f1f0fb",
    selection: "#d6cfff",
    dark: false,
  }),
  variants: {
    dark: brandColors({
      canvas: "#15131d",
      sidebar: "#100e17",
      surface: "#1b1825",
      raised: "#181621",
      text: "#f0ecfb",
      muted: "#9a92b4",
      border: "#2a2638",
      input: "#363047",
      rowHover: "#231f30",
      rowSelected: "#302a45",
      accent: "#b9a6fb",
      accentForeground: "#1a1433",
      accentHover: "#c9b9fc",
      accentSurface: "#2e2845",
      code: "#1a1724",
      selection: "#453b66",
      dark: true,
    }),
  },
};

const CUE_OCEAN_THEME: ThemeDefinition = {
  id: "cue-ocean",
  label: "Cue Ocean",
  appearance: "light",
  colors: brandColors({
    canvas: "#f8fbfe",
    sidebar: "#ecf4fb",
    surface: "#ffffff",
    raised: "#f2f7fc",
    text: "#0b1a26",
    muted: "#5e7489",
    border: "#d8e6f2",
    input: "#c2d6e8",
    rowHover: "#e0edf8",
    rowSelected: "#d2e6f7",
    accent: "#0284c7",
    accentForeground: "#ffffff",
    accentHover: "#0b93d9",
    accentSurface: "#dcecf8",
    code: "#eef4fa",
    selection: "#bcdcf3",
    dark: false,
  }),
  variants: {
    dark: brandColors({
      canvas: "#0b141c",
      sidebar: "#070e15",
      surface: "#0f1b25",
      raised: "#0e1922",
      text: "#e6f1f8",
      muted: "#7b93a6",
      border: "#1a2a37",
      input: "#233646",
      rowHover: "#12212d",
      rowSelected: "#10304a",
      accent: "#38bdf8",
      accentForeground: "#04182a",
      accentHover: "#5ccaf9",
      accentSurface: "#12304a",
      code: "#0e1a24",
      selection: "#1c4566",
      dark: true,
    }),
  },
};

export const CUE_BRAND_THEMES: ReadonlyArray<ThemeDefinition> = [
  CUE_ELECTRIC_THEME,
  CUE_OCEAN_THEME,
];

export const CUE_BRAND_THEME_IDS = ["cue-electric", "cue-ocean"] as const;
