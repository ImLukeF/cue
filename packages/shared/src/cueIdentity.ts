/**
 * The Cue product identity.
 *
 * Installed V1 apps auto-update into this build and keep their macOS
 * permissions, keychain items and data only while these values stay exactly
 * as V1 shipped them. `scripts/check-branding.ts` fails when one of them, or a
 * place that should read them, regresses to the upstream T3 Code value after a
 * merge. See `docs/branding.md`.
 */

/** User-visible product name. Window titles append a stage label. */
export const CUE_PRODUCT_NAME = "Cue";

/** macOS bundle id, Windows AppUserModelID and electron-builder `appId`. */
export const CUE_APP_ID = "app.cue.desktop";

/** Packaged stable product name; also the macOS keychain and app bundle name. */
export const CUE_DESKTOP_PRODUCT_NAME = "Cue";
export const CUE_NIGHTLY_DESKTOP_PRODUCT_NAME = "Cue (Nightly)";

/** Electron profile folders under the OS app-data directory. */
export const CUE_USER_DATA_DIR_NAME = "Cue";
export const CUE_DEVELOPMENT_USER_DATA_DIR_NAME = "Cue (Dev)";

export const CUE_PROTOCOL_SCHEME = "cue";
export const CUE_DEVELOPMENT_PROTOCOL_SCHEME = "cue-dev";

/** Packaged executable, npm-style package name and electron-updater cache name. */
export const CUE_EXECUTABLE_NAME = "cue";
export const CUE_PUBLISHER_NAME = "Cue";

/** Base data directory under the user's home; worktrees use the same name locally. */
export const CUE_HOME_DIRECTORY_NAME = ".cue";

/** GitHub repository whose releases carry the desktop update feed. */
export const CUE_UPDATE_REPOSITORY = "ImLukeF/cue";
export const CUE_SITE_URL = "https://github.com/ImLukeF/cue";
/** The hosted web app; prompt links point here so any browser can open them. */
export const CUE_HOSTED_APP_URL = "https://heyparley.app";
export const CUE_SUPPORT_EMAIL = "support@heyparley.app";

/**
 * A packaged, opt-in local QA build (`X.Y.Z-localtest.N`). It never shares
 * the Alpha app's state, bundle id or update feed.
 */
export const CUE_LOCAL_TEST_APP_NAME = "Cue Local Test";
export const CUE_LOCAL_TEST_APP_ID = "app.cue.desktop.localtest";
export const CUE_LOCAL_TEST_HOME_DIRECTORY_NAME = ".cue-local-test";

function isCueLocalTestVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+-localtest\.\d+$/.test(version);
}

/**
 * A packaged demo build (`X.Y.Z-demo.N`) for showing the app with made-up
 * data. Like the local test build it has its own state, bundle id and no
 * update feed, so it can run next to Alpha and Local Test.
 */
const CUE_DEMO_APP_NAME = "Cue Demo";
const CUE_DEMO_APP_ID = "app.cue.desktop.demo";
const CUE_DEMO_HOME_DIRECTORY_NAME = ".cue-demo";

function isCueDemoVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+-demo\.\d+$/.test(version);
}

/**
 * The separate identity of a local build (local test or demo): app and
 * Electron profile name, bundle id and home directory. `undefined` for
 * Alpha, nightly and dev builds, which keep the V1 identity.
 */
export interface CueLocalBuildIdentity {
  readonly appName: string;
  /** macOS menu bar and app menu name; only the demo drops its suffix, for recordings. */
  readonly menuBarName: string;
  readonly appId: string;
  readonly homeDirectoryName: string;
}

export function resolveCueLocalBuildIdentity(
  version: string,
): CueLocalBuildIdentity | undefined {
  if (isCueLocalTestVersion(version)) {
    return {
      appName: CUE_LOCAL_TEST_APP_NAME,
      menuBarName: CUE_LOCAL_TEST_APP_NAME,
      appId: CUE_LOCAL_TEST_APP_ID,
      homeDirectoryName: CUE_LOCAL_TEST_HOME_DIRECTORY_NAME,
    };
  }
  if (isCueDemoVersion(version)) {
    return {
      appName: CUE_DEMO_APP_NAME,
      menuBarName: CUE_PRODUCT_NAME,
      appId: CUE_DEMO_APP_ID,
      homeDirectoryName: CUE_DEMO_HOME_DIRECTORY_NAME,
    };
  }
  return undefined;
}

/** What kind of build reports product telemetry, so test traffic can be told from users. */
export type CueBuildKind = "dev" | "localtest" | "rc" | "nightly" | "stable";

/**
 * Derived from the packaged app version alone. Unpackaged runs are dev builds
 * whatever version their package.json carries; demo builds count as local
 * builds, preview builds as nightly ones, and any other prerelease as an rc.
 */
export function resolveCueBuildKind(input: {
  readonly packaged: boolean;
  readonly version: string;
}): CueBuildKind {
  if (!input.packaged) return "dev";
  if (resolveCueLocalBuildIdentity(input.version)) return "localtest";
  if (/^[^-+]+-(?:nightly|preview)\.\d{8}\.\d+$/.test(input.version)) return "nightly";
  if (/^\d+\.\d+\.\d+$/.test(input.version)) return "stable";
  return "rc";
}
