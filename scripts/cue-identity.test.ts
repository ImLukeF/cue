import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Identity from "@t3tools/shared/cueIdentity";

import {
  createBuildConfig,
  resolveDesktopProductName,
  resolveMacMenuBarInfoPlistStrings,
} from "./build-desktop-artifact.ts";

// Installed V1 apps auto-update into this build and keep their macOS
// permissions only while these values stay exactly as V1 shipped them. The
// literals are copied from V1 on purpose: do not derive them from the module.
const V1 = {
  appId: "app.cue.desktop",
  localTestAppId: "app.cue.desktop.localtest",
  productName: "Cue (Alpha)",
  nightlyProductName: "Cue (Nightly)",
  localTestProductName: "Cue Local Test",
  schemes: ["cue", "cue-dev"],
  homeDirectory: ".cue",
  localTestHomeDirectory: ".cue-local-test",
  executableName: "cue",
  userDataDirectory: "Cue",
  developmentUserDataDirectory: "Cue (Dev)",
  updateRepository: "ImLukeF/cue",
} as const;

// macOS also registers http and https so the app can be the default web
// browser (product flag `defaultBrowser`). Local builds keep this entry; only
// the app's own schemes stay off them.
const MAC_WEB_BROWSER_PROTOCOL = {
  name: "Web site URL",
  schemes: ["http", "https"],
  role: "Viewer",
} as const;

const releaseEnvironment = Layer.mergeAll(
  NodeServices.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: { GITHUB_REPOSITORY: V1.updateRepository } })),
);

it("keeps the V1 identity constants", () => {
  assert.equal(Identity.CUE_APP_ID, V1.appId);
  assert.equal(Identity.CUE_LOCAL_TEST_APP_ID, V1.localTestAppId);
  assert.equal(Identity.CUE_DESKTOP_PRODUCT_NAME, V1.productName);
  assert.equal(Identity.CUE_NIGHTLY_DESKTOP_PRODUCT_NAME, V1.nightlyProductName);
  assert.equal(Identity.CUE_LOCAL_TEST_APP_NAME, V1.localTestProductName);
  assert.deepStrictEqual(
    [Identity.CUE_PROTOCOL_SCHEME, Identity.CUE_DEVELOPMENT_PROTOCOL_SCHEME],
    V1.schemes,
  );
  assert.equal(Identity.CUE_HOME_DIRECTORY_NAME, V1.homeDirectory);
  assert.equal(Identity.CUE_LOCAL_TEST_HOME_DIRECTORY_NAME, V1.localTestHomeDirectory);
  assert.equal(Identity.CUE_EXECUTABLE_NAME, V1.executableName);
  assert.equal(Identity.CUE_USER_DATA_DIR_NAME, V1.userDataDirectory);
  assert.equal(Identity.CUE_DEVELOPMENT_USER_DATA_DIR_NAME, V1.developmentUserDataDirectory);
  assert.equal(Identity.CUE_UPDATE_REPOSITORY, V1.updateRepository);
});

it("names packaged builds as V1 did", () => {
  assert.equal(resolveDesktopProductName("0.0.46"), V1.productName);
  assert.equal(resolveDesktopProductName("0.0.46-nightly.20261005.1"), V1.nightlyProductName);
  assert.equal(resolveDesktopProductName("0.0.46-localtest.1"), V1.localTestProductName);
  assert.equal(resolveDesktopProductName("0.0.46-demo.1"), "Cue Demo");
});

it.effect("packages releases with the V1 app id, schemes and update feed", () =>
  Effect.gen(function* () {
    for (const [platform, target] of [
      ["mac", "dmg"],
      ["linux", "AppImage"],
      ["win", "nsis"],
    ] as const) {
      const config = yield* createBuildConfig(
        platform,
        target,
        "0.0.46",
        false,
        false,
        undefined,
        undefined,
      );
      assert.equal(config.appId, V1.appId);
      assert.equal(config.productName, V1.productName);
      assert.deepStrictEqual(config.publish, [
        { provider: "github", owner: "ImLukeF", repo: "cue", releaseType: "release" },
      ]);
    }

    const mac = yield* createBuildConfig(
      "mac",
      "dmg",
      "0.0.46",
      false,
      false,
      undefined,
      undefined,
    );
    assert.deepStrictEqual((mac.mac as Record<string, unknown>).protocols, [
      { name: "Cue", schemes: V1.schemes },
      MAC_WEB_BROWSER_PROTOCOL,
    ]);
    const linux = yield* createBuildConfig(
      "linux",
      "AppImage",
      "0.0.46",
      false,
      false,
      undefined,
      undefined,
    );
    const linuxConfig = linux.linux as Record<string, unknown>;
    assert.equal(linuxConfig.executableName, V1.executableName);
    assert.deepStrictEqual(linuxConfig.protocols, [{ name: "Cue", schemes: V1.schemes }]);

    const nightly = yield* createBuildConfig(
      "mac",
      "dmg",
      "0.0.46-nightly.20261005.1",
      false,
      false,
      undefined,
      undefined,
    );
    assert.equal(nightly.appId, V1.appId);
    assert.deepStrictEqual(nightly.publish, [
      {
        provider: "github",
        owner: "ImLukeF",
        repo: "cue",
        releaseType: "prerelease",
        channel: "nightly",
      },
    ]);
  }).pipe(Effect.provide(releaseEnvironment)),
);

it.effect("keeps local test and demo builds off the Alpha bundle id, schemes and update feed", () =>
  Effect.gen(function* () {
    for (const [version, appId, productName, menuBarStrings] of [
      ["0.0.46-localtest.1", V1.localTestAppId, V1.localTestProductName, undefined],
      // Only the localized name changes: Electron finds its helpers by the raw CFBundleName.
      [
        "0.0.46-demo.1",
        "app.cue.desktop.demo",
        "Cue Demo",
        '"CFBundleName" = "Cue";\n',
      ],
    ] as const) {
      const config = yield* createBuildConfig(
        "mac",
        "dmg",
        version,
        false,
        false,
        undefined,
        undefined,
      );
      assert.equal(config.appId, appId);
      assert.equal(config.productName, productName);
      // Null, not absent: electron-builder would infer a GitHub feed from a token otherwise.
      assert.isNull(config.publish);
      assert.deepStrictEqual((config.mac as Record<string, unknown>).protocols, [
        MAC_WEB_BROWSER_PROTOCOL,
      ]);
      assert.equal(resolveMacMenuBarInfoPlistStrings(version), menuBarStrings);
      assert.equal(
        (config.extraResources as ReadonlyArray<{ to: string }>).some(
          (resource) => resource.to === "en.lproj",
        ),
        menuBarStrings !== undefined,
      );
    }
    assert.isUndefined(resolveMacMenuBarInfoPlistStrings("0.0.46"));
    assert.isUndefined(resolveMacMenuBarInfoPlistStrings("0.0.46-nightly.20261005.1"));
  }).pipe(Effect.provide(releaseEnvironment)),
);
