import type { ThemeDefinition } from "./themePalettes.ts";

export const CUE_THEME_ID = "cue";
/** Former separate light and dark picker entries, now part of Cue. */
export const CUE_LIGHT_THEME_ID = "cue-light";
export const CUE_DARK_THEME_ID = "cue-dark";

/**
 * Cue's built-in palette: Neutral Alabaster & Carbon Ink in light and Neutral
 * Obsidian & Silver Ink in dark. Unifies desktop/web with Cue's monochrome
 * marketing site and iOS OLED dark theme. Web and desktop only; omitted from
 * BUILT_IN_THEME_IDS, which mobile renders.
 */
export const CUE_THEME: ThemeDefinition = {
  id: CUE_THEME_ID,
  label: "Cue",
  appearance: "light",
  // No pure #ffffff or #000000; links, statuses and alert borders live in apps/web/src/theme.cue.css.
  colors: {
    canvas: "oklch(0.988367 0.001319 286.376)", // #fbfbfc
    chrome: "oklch(0.988367 0.001319 286.376)", // #fbfbfc
    toolbar: "oklch(0.988367 0.001319 286.376)", // #fbfbfc
    toolbarForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    toolbarBorder: "oklch(0.919729 0.004031 286.32)", // #e4e4e7
    toolbarControl: "oklch(0.997025 0 0)", // #fefefe
    toolbarControlForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    toolbarControlHover: "oklch(0.941211 0.005346 286.297)", // #ebebef
    surface: "oklch(0.997025 0 0)", // #fefefe
    surfaceRaised: "oklch(0.997025 0 0)", // #fefefe
    surfaceOverlay: "oklch(0.997025 0 0)", // #fefefe
    text: "oklch(0.172797 0.004446 264.452)", // #0f1012
    textMuted: "oklch(0.485263 0.01179 267.263)", // #5c5f66
    border: "oklch(0.919729 0.004031 286.32)", // #e4e4e7
    input: "oklch(0.895646 0.005413 286.29)", // #dcdce0
    focus: "oklch(0.210331 0.00586 285.885)", // #18181b
    accent: "oklch(0.210331 0.00586 285.885)", // #18181b
    accentForeground: "oklch(0.985104 0 0)", // #fafafa
    secondary: "oklch(0.962 0.003986 286.325)", // #f2f2f5
    secondaryForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    muted: "oklch(0.962 0.003986 286.325)", // #f2f2f5
    mutedForeground: "oklch(0.485263 0.01179 267.263)", // #5c5f66
    placeholder: "oklch(0.562009 0.014678 266.618)", // #71757e
    secondaryLabel: "oklch(0.485263 0.01179 267.263)", // #5c5f66
    iconMuted: "oklch(0.541316 0.014821 266.61)", // #6b6f78
    error: "oklch(0.577099 0.215157 27.325)", // #dc2626
    errorForeground: "oklch(0.443687 0.161321 26.899)", // #991b1b
    errorSurface: "oklch(0.935641 0.030896 17.717)", // #fee2e2
    warning: "oklch(0.66584 0.157422 58.318)", // #d97706
    warningForeground: "oklch(0.473189 0.124699 46.201)", // #92400e
    warningSurface: "oklch(0.961896 0.058027 95.617)", // #fef3c7
    searchMatchBackground: "oklch(0.924277 0.115127 95.746)", // #fde68a
    searchMatchForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    searchMatchActiveBackground: "oklch(0.76859 0.164659 70.08)", // #f59e0b
    searchMatchActiveForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    update: "oklch(0.210331 0.00586 285.885)", // #18181b
    updateForeground: "oklch(0.210331 0.00586 285.885)", // #18181b
    updateSurface: "oklch(0.944229 0.005342 286.297)", // #ececf0
    accentSurface: "oklch(0.944229 0.005342 286.297)", // #ececf0
    accentSurfaceForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    messageSurface: "oklch(0.958996 0.003989 286.324)", // #f1f1f4
    messageForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    messageAction: "oklch(0.210331 0.00586 285.885)", // #18181b
    messageActionForeground: "oklch(0.985104 0 0)", // #fafafa
    messageActionHover: "oklch(0.303159 0.008917 285.856)", // #2e2e33
    codeBackground: "oklch(0.95599 0.003992 286.324)", // #f0f0f3
    codeForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    sidebar: "oklch(0.967717 0.002653 286.35)", // #f4f4f6
    sidebarForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    sidebarMutedForeground: "oklch(0.485263 0.01179 267.263)", // #5c5f66
    sidebarControlSurface: "oklch(0.941211 0.005346 286.297)", // #ebebef
    sidebarRowHover: "oklch(0.941211 0.005346 286.297)", // #ebebef
    sidebarRowActive: "oklch(0.920308 0.006723 286.267)", // #e4e4e9
    sidebarRowSelected: "oklch(0.920308 0.006723 286.267)", // #e4e4e9
    sidebarBorder: "oklch(0.919729 0.004031 286.32)", // #e4e4e7
    terminalBackground: "oklch(0.988367 0.001319 286.376)", // #fbfbfc
    terminalForeground: "oklch(0.172797 0.004446 264.452)", // #0f1012
    terminalCursor: "oklch(0.210331 0.00586 285.885)", // #18181b
    terminalSelection: "oklch(0.920308 0.006723 286.267)", // #e4e4e9
    terminalScrollbar: "oklch(0.871108 0.005451 286.286)", // #d4d4d8
    terminalScrollbarHover: "oklch(0.711815 0.012937 286.067)", // #a1a1aa
  },
  variants: {
    dark: {
      canvas: "oklch(0.181957 0.004387 264.459)", // #111214
      chrome: "oklch(0.181957 0.004387 264.459)", // #111214
      toolbar: "oklch(0.181957 0.004387 264.459)", // #111214
      toolbarForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      toolbarBorder: "oklch(0.277856 0.009272 276.777)", // #27282d
      toolbarControl: "oklch(0.213621 0.006075 271.124)", // #18191c
      toolbarControlForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      toolbarControlHover: "oklch(0.260795 0.011598 270.942)", // #22242a
      surface: "oklch(0.213621 0.006075 271.124)", // #18191c
      surfaceRaised: "oklch(0.234622 0.008252 264.404)", // #1c1e22
      surfaceOverlay: "oklch(0.213621 0.006075 271.124)", // #18191c
      text: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      textMuted: "oklch(0.692327 0.013913 266.658)", // #989ca5
      border: "oklch(0.277856 0.009272 276.777)", // #27282d
      input: "oklch(0.31753 0.01102 271.055)", // #303238
      focus: "oklch(0.958234 0.004147 271.369)", // #f0f1f4
      accent: "oklch(0.958234 0.004147 271.369)", // #f0f1f4
      accentForeground: "oklch(0.181957 0.004387 264.459)", // #111214
      secondary: "oklch(0.239336 0.010017 268.261)", // #1d1f24
      secondaryForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      muted: "oklch(0.239336 0.010017 268.261)", // #1d1f24
      mutedForeground: "oklch(0.692327 0.013913 266.658)", // #989ca5
      placeholder: "oklch(0.659875 0.015486 268.423)", // #8e929c
      secondaryLabel: "oklch(0.692327 0.013913 266.658)", // #989ca5
      iconMuted: "oklch(0.659875 0.015486 268.423)", // #8e929c
      error: "oklch(0.636834 0.207849 25.331)", // #ef4444
      errorForeground: "oklch(0.80769 0.103486 19.571)", // #fca5a5
      errorSurface: "oklch(0.233396 0.037459 14.796)", // #2d1618
      warning: "oklch(0.76859 0.164659 70.08)", // #f59e0b
      warningForeground: "oklch(0.878967 0.15342 91.605)", // #fcd34d
      warningSurface: "oklch(0.265602 0.032892 83.704)", // #2d2412
      searchMatchBackground: "oklch(0.455299 0.08371 86.636)", // #6b5314
      searchMatchForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      searchMatchActiveBackground: "oklch(0.795243 0.161668 86.047)", // #eab308
      searchMatchActiveForeground: "oklch(0.181957 0.004387 264.459)", // #111214
      update: "oklch(0.958234 0.004147 271.369)", // #f0f1f4
      updateForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      updateSurface: "oklch(0.260795 0.011598 270.942)", // #22242a
      accentSurface: "oklch(0.260795 0.011598 270.942)", // #22242a
      accentSurfaceForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      messageSurface: "oklch(0.230343 0.008292 264.399)", // #1b1d21
      messageForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      messageAction: "oklch(0.958234 0.004147 271.369)", // #f0f1f4
      messageActionForeground: "oklch(0.181957 0.004387 264.459)", // #111214
      messageActionHover: "oklch(0.887978 0.005878 264.53)", // #d8dade
      codeBackground: "oklch(0.226045 0.008332 264.395)", // #1a1c20
      codeForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      sidebar: "oklch(0.158823 0.004543 264.438)", // #0c0d0f
      sidebarForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      sidebarMutedForeground: "oklch(0.692327 0.013913 266.658)", // #989ca5
      sidebarControlSurface: "oklch(0.230343 0.008292 264.399)", // #1b1d21
      sidebarRowHover: "oklch(0.230343 0.008292 264.399)", // #1b1d21
      sidebarRowActive: "oklch(0.269075 0.011504 270.962)", // #24262c
      sidebarRowSelected: "oklch(0.269075 0.011504 270.962)", // #24262c
      sidebarBorder: "oklch(0.264497 0.009761 268.306)", // #23252a
      terminalBackground: "oklch(0.181957 0.004387 264.459)", // #111214
      terminalForeground: "oklch(0.936373 0.004581 258.325)", // #e8eaed
      terminalCursor: "oklch(0.958234 0.004147 271.369)", // #f0f1f4
      terminalSelection: "oklch(0.305954 0.016747 270.819)", // #2c2f38
      terminalScrollbar: "oklch(0.309589 0.011092 271.042)", // #2e3036
      terminalScrollbarHover: "oklch(0.413409 0.015483 271.024)", // #484b54
    },
  },
};
