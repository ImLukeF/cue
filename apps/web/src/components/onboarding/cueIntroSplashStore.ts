import { create } from "zustand";

export const CUE_INTRO_SPLASH_STORAGE_KEY = "cue:intro-splash:v1";

function readCueIntroSplashDismissed(): boolean {
  try {
    return window.localStorage.getItem(CUE_INTRO_SPLASH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function writeCueIntroSplashDismissed(): void {
  try {
    window.localStorage.setItem(CUE_INTRO_SPLASH_STORAGE_KEY, new Date().toISOString());
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}

interface CueIntroSplashState {
  readonly open: boolean;
  readonly autoOpened: boolean;
}

export const useCueIntroSplashStore = create<CueIntroSplashState>(() => ({
  open: false,
  autoOpened: false,
}));

export function openCueIntroSplash(): void {
  useCueIntroSplashStore.setState({ open: true, autoOpened: true });
}

export function maybeAutoOpenCueIntroSplash(): void {
  const current = useCueIntroSplashStore.getState();
  if (current.autoOpened) return;
  const dismissed = readCueIntroSplashDismissed();
  useCueIntroSplashStore.setState({
    open: !dismissed,
    autoOpened: true,
  });
}

export function dismissCueIntroSplash(): void {
  writeCueIntroSplashDismissed();
  useCueIntroSplashStore.setState({ open: false, autoOpened: true });
}
