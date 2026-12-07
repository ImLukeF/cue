import { useGT } from "gt-react";
import { useEffect } from "react";

import { refreshTheme, setTheme } from "../../hooks/useTheme";
import { isMacPlatform } from "../../lib/utils";
import { DEFAULT_THEME_PREFERENCE } from "../../themePalette";
import { stackedThreadToast, toastManager } from "../ui/toast";

const SAFE_MODE_STORAGE_KEY = "cue:panels-safe-mode";
const safeModeListeners = new Set<() => void>();

export function isCuePanelsSafeMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(SAFE_MODE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setCuePanelsSafeMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (enabled) window.sessionStorage.setItem(SAFE_MODE_STORAGE_KEY, "1");
    else window.sessionStorage.removeItem(SAFE_MODE_STORAGE_KEY);
  } catch {}
  for (const listener of safeModeListeners) listener();
}

export function subscribeCuePanelsSafeMode(listener: () => void): () => void {
  safeModeListeners.add(listener);
  return () => {
    safeModeListeners.delete(listener);
  };
}

/**
 * Emergency UI reset: restores Cue's default theme, clears any active theme
 * preview/CSS override, and pauses custom panels in safe mode for this session.
 */
export function resetCueUiSafety(): void {
  setCuePanelsSafeMode(true);
  setTheme(DEFAULT_THEME_PREFERENCE);
  refreshTheme({ preservePreview: false });
}

export function isEmergencyResetShortcut(event: KeyboardEvent, platform: string): boolean {
  if (event.key !== "Escape") return false;
  if (!event.shiftKey || !event.altKey) return false;
  return isMacPlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export async function captureCueWindowScreenshot(): Promise<{
  readonly path: string;
  readonly width: number;
  readonly height: number;
} | null> {
  const capture = window.desktopBridge?.captureAppScreenshot;
  if (!capture) return null;
  const result = await capture();
  if (!result) return null;
  try {
    await navigator.clipboard?.writeText(result.path);
  } catch {}
  return { path: result.path, width: result.width, height: result.height };
}

/**
 * Unbindable recovery hotkey (`Cmd+Option+Shift+Esc` on macOS, `Ctrl+Alt+Shift+Esc`
 * elsewhere) so a broken custom theme, CSS snippet, or custom panel can never trap the window.
 */
export function CueUiSafetyHost() {
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers a global unbindable emergency UI reset listener on window
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isEmergencyResetShortcut(event, navigator.platform)) return;
      event.preventDefault();
      event.stopPropagation();
      resetCueUiSafety();
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`Cue UI reset to defaults`,
          description: gt`Restored the default theme and paused custom panels for this session.`,
        }),
      );
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [gt]);

  return null;
}
