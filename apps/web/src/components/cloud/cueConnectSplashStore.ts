import { create } from "zustand";

interface CueConnectSplashState {
  readonly open: boolean;
}

export const useCueConnectSplashStore = create<CueConnectSplashState>(() => ({
  open: false,
}));

export function openCueConnectSplash(): void {
  useCueConnectSplashStore.setState({ open: true });
}

export function closeCueConnectSplash(): void {
  useCueConnectSplashStore.setState({ open: false });
}
