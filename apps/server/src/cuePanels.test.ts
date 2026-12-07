import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as CuePanels from "./cuePanels.ts";

describe("CuePanelsService", () => {
  it.effect(
    "writes AGENTS.md and cue-panel.d.ts on startup and supports write/list/read/delete",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "cue-panels-test-" });
        const panelsLayer = CuePanels.layer.pipe(
          Layer.provide(ServerConfig.ServerConfig.layerTest(baseDir, baseDir)),
        );

        yield* Effect.gen(function* () {
          const panels = yield* CuePanels.CuePanelsService;
          assert.isTrue(yield* fs.exists(path.join(panels.panelsDir, "AGENTS.md")));
          assert.isTrue(yield* fs.exists(path.join(panels.panelsDir, "cue-panel.d.ts")));

          const created = yield* panels.writePanel({
            id: "pulse-board",
            title: "Pulse Board",
            description: "Live pulse",
            html: "<h1>Hello Cue</h1>",
          });
          assert.strictEqual(created.id, "pulse-board");
          assert.strictEqual(created.title, "Pulse Board");
          assert.include(created.html, "Hello Cue");

          const snapshot = yield* panels.list;
          assert.strictEqual(snapshot.panels.length, 1);
          assert.strictEqual(snapshot.panels[0]?.id, "pulse-board");

          // Break panel.json and verify last-good bundle stays served while .error is written.
          yield* fs.writeFileString(
            path.join(panels.panelsDir, "pulse-board", "panel.json"),
            "{ broken json",
          );
          const degraded = yield* panels.readPanel("pulse-board");
          assert.isNotNull(degraded);
          assert.include(degraded?.html ?? "", "Hello Cue");
          assert.include(degraded?.error ?? "", "Invalid panel.json");
          assert.isTrue(yield* fs.exists(path.join(panels.panelsDir, "pulse-board.error")));

          const deleted = yield* panels.deletePanel("pulse-board");
          assert.isTrue(deleted);
          assert.strictEqual((yield* panels.list).panels.length, 0);
          assert.isFalse(yield* fs.exists(path.join(panels.panelsDir, "pulse-board.error")));
        }).pipe(Effect.provide(panelsLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
