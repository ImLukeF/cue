import type { ThemeDefinition } from "./themePalettes.ts";

export const CUE_THEME_ID = "cue";
/** Former separate light and dark picker entries, now part of Cue. */
export const CUE_LIGHT_THEME_ID = "cue-light";
export const CUE_DARK_THEME_ID = "cue-dark";

/**
 * The Cue look as a built-in palette: Dimmed Cream & Forest in light (all
 * three panes in matte stone), and its night match in dark: warm charcoal,
 * oat text and the same forest accent, with one shared tone for every sidebar
 * row state. Web and desktop only: it is not part of BUILT_IN_THEME_IDS,
 * which the mobile app renders.
 */
export const CUE_THEME: ThemeDefinition = {
  id: CUE_THEME_ID,
  label: "Cue",
  appearance: "light",
  // No pure white or black. Links, statuses and alert borders are not palette
  // roles; they live with the semantic tokens in apps/web/src/theme.cue.css.
  colors: {
    canvas: "oklch(0.919239 0.014083 88.688)", // #e8e4da
    chrome: "oklch(0.919239 0.014083 88.688)", // #e8e4da
    toolbar: "oklch(0.919239 0.014083 88.688)", // #e8e4da
    toolbarForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    toolbarBorder: "oklch(0.829816 0.019951 90.567)", // #ccc7b9
    toolbarControl: "oklch(0.943205 0.011142 89.725)", // #efece4
    toolbarControlForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    toolbarControlHover: "oklch(0.86336 0.018175 92.705)", // #d6d2c5
    surface: "oklch(0.943205 0.011142 89.725)", // #efece4
    surfaceRaised: "oklch(0.943205 0.011142 89.725)", // #efece4
    surfaceOverlay: "oklch(0.943205 0.011142 89.725)", // #efece4
    text: "oklch(0.253876 0.015854 160.714)", // #1c2520
    textMuted: "oklch(0.471743 0.020531 158.518)", // #525f57
    border: "oklch(0.829816 0.019951 90.567)", // #ccc7b9
    input: "oklch(0.829816 0.019951 90.567)", // #ccc7b9
    focus: "oklch(0.41873 0.059948 162.613)", // #2b5743
    accent: "oklch(0.41873 0.059948 162.613)", // #2b5743
    accentForeground: "oklch(0.943205 0.011142 89.725)", // #efece4
    secondary: "oklch(0.891539 0.015463 90.245)", // #dfdbd0
    secondaryForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    muted: "oklch(0.891539 0.015463 90.245)", // #dfdbd0
    mutedForeground: "oklch(0.471743 0.020531 158.518)", // #525f57
    placeholder: "oklch(0.569635 0.019643 158.735)", // #6e7b73
    secondaryLabel: "oklch(0.471743 0.020531 158.518)", // #525f57
    iconMuted: "oklch(0.569635 0.019643 158.735)", // #6e7b73
    error: "oklch(0.409576 0.115447 28.08)", // #7d2b24
    errorForeground: "oklch(0.409576 0.115447 28.08)", // #7d2b24
    errorSurface: "oklch(0.896823 0.021511 28.34)", // #ebd8d5
    warning: "oklch(0.772406 0.172798 65.367)",
    warningForeground: "oklch(0.557046 0.158291 45.359)",
    warningSurface: "oklch(0.976109 0.018029 78.244)",
    searchMatchBackground: "oklch(0.915 0.11 85)",
    searchMatchForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    searchMatchActiveBackground: "oklch(0.774202 0.151946 74.331)",
    searchMatchActiveForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    update: "oklch(0.41873 0.059948 162.613)", // #2b5743
    updateForeground: "oklch(0.41873 0.059948 162.613)", // #2b5743
    updateSurface: "oklch(0.892753 0.016934 151.08)", // #d4dfd6
    accentSurface: "oklch(0.86336 0.018175 92.705)", // #d6d2c5
    accentSurfaceForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    messageSurface: "oklch(0.881802 0.019456 152.782)", // #cfdcd2
    messageForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    messageAction: "oklch(0.41873 0.059948 162.613)", // #2b5743
    messageActionForeground: "oklch(0.943205 0.011142 89.725)", // #efece4
    messageActionHover: "oklch(0.361846 0.050646 163.258)", // #224636
    codeBackground: "oklch(0.892753 0.016934 151.08)", // #d4dfd6
    codeForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    sidebar: "oklch(0.891539 0.015463 90.245)", // #dfdbd0
    sidebarForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    sidebarMutedForeground: "oklch(0.471743 0.020531 158.518)", // #525f57
    sidebarControlSurface: "oklch(0.86336 0.018175 92.705)", // #d6d2c5
    sidebarRowHover: "oklch(0.86336 0.018175 92.705)", // #d6d2c5
    sidebarRowActive: "oklch(0.892753 0.016934 151.08)", // #d4dfd6
    sidebarRowSelected: "oklch(0.892753 0.016934 151.08)", // #d4dfd6
    sidebarBorder: "oklch(0.829816 0.019951 90.567)", // #ccc7b9
    terminalBackground: "oklch(0.919239 0.014083 88.688)", // #e8e4da
    terminalForeground: "oklch(0.253876 0.015854 160.714)", // #1c2520
    terminalCursor: "oklch(0.41873 0.059948 162.613)", // #2b5743
    terminalSelection: "oklch(0.881802 0.019456 152.782)", // #cfdcd2
    terminalScrollbar: "oklch(0.829816 0.019951 90.567)", // #ccc7b9
    terminalScrollbarHover: "oklch(0.723273 0.017131 114.506)", // #a5a79b
  },
  variants: {
    dark: {
      canvas: "oklch(0.1972 0.0055 264.5)", // #141518
      chrome: "oklch(0.1972 0.0055 264.5)", // #141518
      toolbar: "oklch(0.1972 0.0055 264.5)", // #141518
      toolbarForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      toolbarBorder: "oklch(0.3118 0.0116 264.5)", // #2e3038
      toolbarControl: "oklch(0.2314 0.0074 264.5)", // #1c1d21
      toolbarControlForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      toolbarControlHover: "oklch(0.2683 0.0085 264.5)", // #24262b
      surface: "oklch(0.2314 0.0074 264.5)", // #1c1d21
      surfaceRaised: "oklch(0.2314 0.0074 264.5)", // #1c1d21
      surfaceOverlay: "oklch(0.2314 0.0074 264.5)", // #1c1d21
      text: "oklch(0.9498 0.0048 264.5)", // #eceef2
      textMuted: "oklch(0.7176 0.0168 264.5)", // #9ea3b0
      border: "oklch(0.3118 0.0116 264.5)", // #2e3038
      input: "oklch(0.3118 0.0116 264.5)", // #2e3038
      focus: "oklch(0.5112 0.1932 265.2)", // #3b5bdb
      accent: "oklch(0.5112 0.1932 265.2)", // #3b5bdb
      accentForeground: "oklch(0.9688 0.0038 264.5)", // #f4f5f8
      secondary: "oklch(0.2683 0.0085 264.5)", // #24262b
      secondaryForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      muted: "oklch(0.2683 0.0085 264.5)", // #24262b
      mutedForeground: "oklch(0.7176 0.0168 264.5)", // #9ea3b0
      placeholder: "oklch(0.6298 0.0168 264.5)", // #848996
      secondaryLabel: "oklch(0.7176 0.0168 264.5)", // #9ea3b0
      iconMuted: "oklch(0.6298 0.0168 264.5)", // #848996
      error: "oklch(0.75827 0.0876 25.477)", // #e39b94
      errorForeground: "oklch(0.790373 0.076586 24.972)", // #e8a8a2
      errorSurface: "oklch(0.295057 0.029158 25.729)", // #3a2725
      warning: "oklch(0.733336 0.097936 80.201)", // #c9a25e
      warningForeground: "oklch(0.792781 0.091429 81.853)", // #d9b676
      warningSurface: "oklch(0.310503 0.029525 90.867)", // #36301f
      searchMatchBackground: "oklch(0.441816 0.052629 90.674)", // #5e5230
      searchMatchForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      searchMatchActiveBackground: "oklch(0.733336 0.097936 80.201)", // #c9a25e
      searchMatchActiveForeground: "oklch(0.1972 0.0055 264.5)", // #141518
      update: "oklch(0.5112 0.1932 265.2)", // #3b5bdb
      updateForeground: "oklch(0.742 0.128 264.5)", // #8da6ff
      updateSurface: "oklch(0.2736 0.0112 264.5)", // #25272e
      accentSurface: "oklch(0.2683 0.0085 264.5)", // #24262b
      accentSurfaceForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      messageSurface: "oklch(0.2654 0.0168 264.5)", // #222530
      messageForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      messageAction: "oklch(0.5112 0.1932 265.2)", // #3b5bdb
      messageActionForeground: "oklch(0.9688 0.0038 264.5)", // #f4f5f8
      messageActionHover: "oklch(0.4648 0.1782 265.2)", // #324fc4
      codeBackground: "oklch(0.2736 0.0112 264.5)", // #25272e
      codeForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      sidebar: "oklch(0.1753 0.0055 264.5)", // #101114
      sidebarForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      sidebarMutedForeground: "oklch(0.7176 0.0168 264.5)", // #9ea3b0
      sidebarControlSurface: "oklch(0.2736 0.0112 264.5)", // #25272e
      sidebarRowHover: "oklch(0.2736 0.0112 264.5)", // #25272e
      sidebarRowActive: "oklch(0.2736 0.0112 264.5)", // #25272e
      sidebarRowSelected: "oklch(0.2736 0.0112 264.5)", // #25272e
      sidebarBorder: "oklch(0.3118 0.0116 264.5)", // #2e3038
      terminalBackground: "oklch(0.1972 0.0055 264.5)", // #141518
      terminalForeground: "oklch(0.9498 0.0048 264.5)", // #eceef2
      terminalCursor: "oklch(0.742 0.128 264.5)", // #8da6ff
      terminalSelection: "oklch(0.318 0.058 264.5)", // #273252
      terminalScrollbar: "oklch(0.3118 0.0116 264.5)", // #2e3038
      terminalScrollbarHover: "oklch(0.4021 0.0148 264.5)", // #454854
    },
  },
};
