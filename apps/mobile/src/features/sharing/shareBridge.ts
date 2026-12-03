import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

interface T3ShareBridgeNativeModule {
  publishShareTargets(json: string): Promise<boolean>;
  publishShareCredentials(json: string): Promise<boolean>;
  clearShareCredentials(): Promise<boolean>;
  donateThreadSuggestion(
    threadId: string,
    title: string,
    subtitle: string | null,
    environmentId: string,
  ): Promise<boolean>;
  consumeShareHandoff(): Promise<string | null>;
}

function nativeBridge(): T3ShareBridgeNativeModule | null {
  if (Platform.OS !== "ios") return null;
  return requireOptionalNativeModule<T3ShareBridgeNativeModule>("T3ShareBridge");
}

export async function publishIosShareTargets(json: string): Promise<boolean> {
  const mod = nativeBridge();
  if (!mod) return false;
  try {
    return await mod.publishShareTargets(json);
  } catch {
    return false;
  }
}

export async function publishIosShareCredentials(json: string): Promise<boolean> {
  const mod = nativeBridge();
  if (!mod) return false;
  try {
    return await mod.publishShareCredentials(json);
  } catch {
    return false;
  }
}

export async function clearIosShareCredentials(): Promise<boolean> {
  const mod = nativeBridge();
  if (!mod) return false;
  try {
    return await mod.clearShareCredentials();
  } catch {
    return false;
  }
}

export async function donateIosThreadShareSuggestion(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly projectTitle?: string | null;
}): Promise<boolean> {
  const mod = nativeBridge();
  if (!mod) return false;
  try {
    return await mod.donateThreadSuggestion(
      input.threadId,
      input.title,
      input.projectTitle ?? null,
      input.environmentId,
    );
  } catch {
    return false;
  }
}

export async function consumeIosShareHandoff(): Promise<string | null> {
  const mod = nativeBridge();
  if (!mod) return null;
  try {
    return await mod.consumeShareHandoff();
  } catch {
    return null;
  }
}
