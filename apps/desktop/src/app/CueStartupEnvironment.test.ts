import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { applyCueStartupEnvironment } from "./CueStartupEnvironment.ts";

const posixJoin = (...segments: string[]) => segments.join("/");

const makeEnvironment = (appVersion: string, env: Record<string, string | undefined>) =>
  DesktopEnvironment.DesktopEnvironment.pipe(
    Effect.provide(
      DesktopEnvironment.layer({
        dirname: "/repo/apps/desktop/dist-electron",
        homeDirectory: "/Users/alice",
        platform: "darwin",
        processArch: "arm64",
        appVersion,
        appPath: "/Applications/Cue (Alpha).app/Contents/Resources/app.asar",
        isPackaged: true,
        resourcesPath: "/Applications/Cue (Alpha).app/Contents/Resources",
        runningUnderArm64Translation: false,
      }).pipe(
        Layer.provide(
          Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
        ),
      ),
    ),
  );

describe("Cue desktop identity", () => {
  it.effect("keeps V1's home directory, app id and window name", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = {};
      applyCueStartupEnvironment({
        env,
        appVersion: "0.0.46",
        homeDirectory: "/Users/alice",
        joinPath: posixJoin,
      });
      assert.deepStrictEqual(env, {});

      const environment = yield* makeEnvironment("0.0.46", env);
      assert.equal(environment.baseDir, "/Users/alice/.cue");
      assert.equal(environment.stateDir, "/Users/alice/.cue/userdata");
      assert.equal(environment.appUserModelId, "app.cue.desktop");
      assert.equal(environment.displayName, "Cue");
      assert.equal(environment.menuBarName, "Cue");
    }),
  );

  it.effect("maps CUE_ variables before the desktop reads its config", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = {
        CUE_HOME: "/Volumes/work/.cue",
        T3CODE_HOME: "/Users/alice/.t3",
      };
      applyCueStartupEnvironment({
        env,
        appVersion: "0.0.46",
        homeDirectory: "/Users/alice",
        joinPath: posixJoin,
      });

      const environment = yield* makeEnvironment("0.0.46", env);
      assert.equal(environment.baseDir, "/Volumes/work/.cue");
    }),
  );

  it.effect("isolates a local test build from the Alpha app", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = {
        T3CODE_HOME: "/Users/alice/.cue",
        T3CODE_PORT: "3773",
        VITE_DEV_SERVER_URL: "http://localhost:5173",
      };
      applyCueStartupEnvironment({
        env,
        appVersion: "0.0.46-localtest.1",
        homeDirectory: "/Users/alice",
        joinPath: posixJoin,
      });
      assert.deepStrictEqual(env, {
        T3CODE_HOME: "/Users/alice/.cue-local-test",
        T3CODE_DISABLE_AUTO_UPDATE: "true",
      });

      const environment = yield* makeEnvironment("0.0.46-localtest.1", env);
      assert.equal(environment.baseDir, "/Users/alice/.cue-local-test");
      assert.equal(environment.stateDir, "/Users/alice/.cue-local-test/userdata");
      assert.equal(environment.appUserModelId, "app.cue.desktop.localtest");
      assert.equal(environment.displayName, "Cue Local Test");
      assert.equal(environment.menuBarName, "Cue Local Test");
    }),
  );

  it.effect("isolates a demo build from the Alpha and local test apps", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = {
        T3CODE_HOME: "/Users/alice/.cue-local-test",
        T3CODE_PORT: "3773",
      };
      applyCueStartupEnvironment({
        env,
        appVersion: "0.0.46-demo.1",
        homeDirectory: "/Users/alice",
        joinPath: posixJoin,
      });
      assert.deepStrictEqual(env, {
        T3CODE_HOME: "/Users/alice/.cue-demo",
        T3CODE_DISABLE_AUTO_UPDATE: "true",
      });

      const environment = yield* makeEnvironment("0.0.46-demo.1", env);
      assert.equal(environment.stateDir, "/Users/alice/.cue-demo/userdata");
      assert.equal(environment.appUserModelId, "app.cue.desktop.demo");
      assert.equal(environment.displayName, "Cue Demo");
      assert.equal(environment.menuBarName, "Cue");
    }),
  );
});
