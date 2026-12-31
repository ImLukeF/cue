import {
  createHourlyCheck,
  fetchAppStoreUpdate,
  storePageUrl,
} from "@t3tools/client-runtime/app-store";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { requireNativeModule } from "expo";
import * as Application from "expo-application";
import { Platform } from "react-native";

import { subscribeAppActive } from "../../lib/appState";
import { whenLaunchSettled } from "../../lib/launchSettled";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";

export const storePlatform = Platform.OS === "ios" ? "ios" : "android";

const playStore =
  Platform.OS === "android"
    ? requireNativeModule<{
        readonly installedByPlay: boolean;
        readVersionCode: () => Promise<number | null>;
      }>("T3StoreUpdate")
    : null;

/** Android's APK from the website: no store installed it, so none can update or rate it. */
export const isWebsiteDownload = playStore !== null && !playStore.installedByPlay;

const WEBSITE_APK = "https://heyparley.app/download/Cue.apk";
const WEBSITE_RELEASE = "https://heyparley.app/download/cue-android.json";
const decodeWebsiteRelease = Schema.decodeUnknownSync(
  Schema.Struct({ applicationId: Schema.String, versionCode: Schema.Number }),
);

/** The newer version code on the website, or null. Development and preview builds have another id. */
async function readWebsiteVersionCode(): Promise<number | null> {
  const response = await fetch(WEBSITE_RELEASE);
  if (!response.ok) throw new Error(`Release lookup failed with ${response.status}.`);
  const release = decodeWebsiteRelease(await response.json());
  return release.applicationId === Application.applicationId &&
    release.versionCode > Number(Application.nativeBuildVersion)
    ? release.versionCode
    : null;
}

/** The newer store release this device can install, or null. */
export const storeUpdateAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:store-update"),
);

async function readStoreUpdate(): Promise<string | null> {
  if (playStore !== null) {
    const versionCode = await (isWebsiteDownload
      ? readWebsiteVersionCode()
      : playStore.readVersionCode());
    return versionCode === null ? null : String(versionCode);
  }
  // The binary's own version: an over-the-air update can change the one in the Expo config.
  const { applicationId, nativeApplicationVersion } = Application;
  if (applicationId === null || nativeApplicationVersion === null) return null;
  return fetchAppStoreUpdate({
    bundleId: applicationId,
    appVersion: nativeApplicationVersion,
    osVersion: String(Platform.Version),
  });
}

export function installStoreUpdateChecks(): () => void {
  const check = createHourlyCheck(async () => {
    appAtomRegistry.set(storeUpdateAtom, await readStoreUpdate());
  });
  const checkAfterLaunch = () => void whenLaunchSettled().then(check);
  checkAfterLaunch();
  return subscribeAppActive(checkAfterLaunch);
}

export function openStorePage(): void {
  void tryOpenExternalUrl(isWebsiteDownload ? WEBSITE_APK : storePageUrl(storePlatform));
}
