import { describe, expect, it } from "@effect/vitest";
import type {
  AttachmentCreateUploadUrlInput,
  AttachmentCreateUploadUrlResult,
  AttachmentDeleteInput,
} from "@t3tools/contracts/assets";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { AtomCommand } from "./runtime.ts";
import { attachmentUploadError } from "./attachmentUploads.ts";
import {
  addedOrderIndex,
  attachmentUploadChunkBytes,
  attachmentUploadStatusError,
  beginAttachmentAddition,
  endAttachmentAddition,
  fileAttachmentUploadBytes,
  insertInAddedOrder,
  previewFileMimeType,
  runAttachmentUploadCycle,
} from "./attachments.ts";

const environmentId = EnvironmentId.make("environment-1");
const registry = {} as AtomRegistry.AtomRegistry;

type CreateUploadUrlCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentCreateUploadUrlInput },
  AttachmentCreateUploadUrlResult,
  never
>;

type RemoveCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentDeleteInput },
  unknown,
  never
>;

function makeCreateUploadUrl(attachmentId: string): CreateUploadUrlCommand {
  return {
    label: "test:create-upload-url",
    run: () =>
      Effect.succeed({
        attachmentId,
        relativeUrl: `/api/attachments/upload/${attachmentId}`,
        expiresAt: 1,
      }),
  };
}

const removeCalls: string[] = [];
const remove: RemoveCommand = {
  label: "test:remove",
  run: (_registry, input) =>
    Effect.sync(() => {
      removeCalls.push(input.input.attachmentId);
    }),
};

const uploadInput: AttachmentCreateUploadUrlInput = {
  type: "file",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 3,
};

describe("runAttachmentUploadCycle", () => {
  it.effect("aborts the transfer and deletes the fresh mint when interrupted", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const transferStarted = Promise.withResolvers<void>();
      let aborted = false;
      const cycle = yield* Effect.forkChild(
        runAttachmentUploadCycle({
          registry,
          createUploadUrl: makeCreateUploadUrl("pending-cancelled"),
          remove,
          environmentId,
          upload: uploadInput,
          resolveUploadUrl: () => "https://environment.test/upload",
          chunkBytes: null,
          transport: () =>
            Effect.callback<void>(() => {
              transferStarted.resolve();
              return Effect.sync(() => {
                aborted = true;
              });
            }),
        }),
      );
      yield* Effect.promise(() => transferStarted.promise);
      yield* Fiber.interrupt(cycle);

      expect(aborted).toBe(true);
      expect(removeCalls).toEqual(["pending-cancelled"]);
    }),
  );

  it.effect("keeps the minted id on transfer failure so the caller can retry or release", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl: makeCreateUploadUrl("pending-failed"),
        remove,
        environmentId,
        upload: uploadInput,
        resolveUploadUrl: () => "https://environment.test/upload",
        chunkBytes: null,
        transport: () => Effect.fail({ _tag: "UploadRejected", status: 413 } as const),
      });

      expect(result).toMatchObject({
        status: "failed",
        step: "transfer",
        attachmentId: "pending-failed",
      });
      expect(removeCalls).toEqual([]);
    }),
  );

  const chunkedCycle = (
    transport: Parameters<typeof runAttachmentUploadCycle<never, never, unknown>>[0]["transport"],
    resolveUploadUrl: (relativeUrl: string) => string | null = (relativeUrl) =>
      `https://environment.test${relativeUrl}`,
    onProgress?: (progress: number) => void,
  ) =>
    runAttachmentUploadCycle({
      registry,
      createUploadUrl: makeCreateUploadUrl("large"),
      remove,
      environmentId,
      upload: { ...uploadInput, sizeBytes: 10 },
      resolveUploadUrl,
      chunkBytes: 4,
      onProgress,
      transport,
    });

  it.effect("sends a large file in chunks and resumes from the one that failed", () =>
    Effect.gen(function* () {
      const sent: string[] = [];
      const progress: number[] = [];
      let host: string | null = "relay";
      const cycle = yield* Effect.forkChild(
        chunkedCycle(
          ({ url, start, end, onProgress }) =>
            Effect.suspend(() => {
              sent.push(`${url} ${start}-${end}`);
              if (sent.length === 2) {
                // The connection drops, and comes back at another address.
                host = null;
                return Effect.fail(attachmentUploadStatusError(530, "Upload failed" as never));
              }
              onProgress(1);
              return Effect.void;
            }),
          (relativeUrl) => (host === null ? null : `https://${host}.test${relativeUrl}`),
          (value) => progress.push(value),
        ),
      );
      yield* TestClock.adjust("1 second");
      host = "lan";
      yield* TestClock.adjust("2 seconds");

      expect(yield* Fiber.join(cycle)).toEqual({ status: "uploaded", attachmentId: "large" });
      expect(sent).toEqual([
        "https://relay.test/api/attachments/upload/large?offset=0 0-4",
        "https://relay.test/api/attachments/upload/large?offset=4 4-8",
        "https://lan.test/api/attachments/upload/large?offset=4 4-8",
        "https://lan.test/api/attachments/upload/large?offset=8 8-10",
      ]);
      expect(progress).toEqual([0.4, 0.8, 1]);
    }),
  );

  it.effect("sends a chunk again when it stops moving", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const cycle = yield* Effect.forkChild(
        chunkedCycle(() => Effect.suspend(() => (++attempts === 1 ? Effect.never : Effect.void))),
      );
      yield* TestClock.adjust("2 minutes");
      expect((yield* Fiber.join(cycle)).status).toBe("uploaded");
      expect(attempts).toBe(4);
    }),
  );

  it.effect("does not repeat a chunk the server refused", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const result = yield* chunkedCycle(() =>
        Effect.suspend(() => {
          attempts++;
          return Effect.fail(
            attachmentUploadError(attachmentUploadStatusError(507, "Disk full" as never)),
          );
        }),
      );
      expect(result).toMatchObject({ status: "failed", step: "transfer", attachmentId: "large" });
      expect(attempts).toBe(1);
    }),
  );
});

describe("fileAttachmentUploadBytes", () => {
  it("takes a large file on any route from a server that takes chunks", () => {
    const usual = 50 * 1024 ** 2;
    const large = 2 * 1024 ** 3;
    const older = { maxUploadBytes: large };
    const chunked = {
      maxUploadBytes: usual,
      chunkedUpload: { maxUploadBytes: large, chunkBytes: 8 * 1024 ** 2 },
    };
    expect(fileAttachmentUploadBytes(older)).toBe(usual);
    expect(fileAttachmentUploadBytes(older, true)).toBe(large);
    expect(fileAttachmentUploadBytes(chunked)).toBe(large);
    expect(attachmentUploadChunkBytes(chunked, usual)).toBeNull();
    expect(attachmentUploadChunkBytes(chunked, usual + 1)).toBe(8 * 1024 ** 2);
    expect(attachmentUploadChunkBytes(older, large)).toBeNull();
  });
});

describe("previewFileMimeType", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it("reads a generic image's type from its bytes and keeps any definite type", () => {
    expect(
      previewFileMimeType({ kind: "image", reportedType: "application/octet-stream", head: png }),
    ).toBe("image/png");
    expect(previewFileMimeType({ kind: "image", reportedType: "", head: png })).toBe("image/png");
    expect(previewFileMimeType({ kind: "image", reportedType: "image/jpeg; q=1", head: png })).toBe(
      "image/jpeg",
    );
    expect(
      previewFileMimeType({ kind: "video", reportedType: "application/octet-stream", head: png }),
    ).toBe("application/octet-stream");
  });
});

describe("insertInAddedOrder", () => {
  const item = (id: string) => ({ id });
  const ids = (held: ReadonlyArray<{ readonly id: string }>) => held.map(({ id }) => id);

  it("puts a slow attachment ahead of the ones added while it was preparing", () => {
    const slow = beginAttachmentAddition();
    const slower = beginAttachmentAddition();
    const fast = beginAttachmentAddition();
    let held = insertInAddedOrder([item("before")], [item("fast")], fast);
    endAttachmentAddition(fast);
    // With no addition, like a path nobody wired up, it is appended.
    held = insertInAddedOrder(held, [item("unprepared")]);
    expect(ids(held)).toEqual(["before", "fast", "unprepared"]);
    // A preparing tile is drawn where its attachment will land.
    expect(addedOrderIndex(held, slower)).toBe(1);

    held = insertInAddedOrder(held, [item("slower-1"), item("slower-2")], slower);
    endAttachmentAddition(slower);
    held = insertInAddedOrder(held, [item("slow")], slow);
    endAttachmentAddition(slow);

    expect(ids(held)).toEqual(["before", "slow", "slower-1", "slower-2", "fast", "unprepared"]);
  });

  it("keeps a preparing attachment behind ones moved or restored into the draft meanwhile", () => {
    const slow = beginAttachmentAddition();
    // Added before `slow`, and only now back in the draft: a move or a restore has no addition.
    const held = insertInAddedOrder([], [item("earlier")]);

    expect(ids(insertInAddedOrder(held, [item("slow")], slow))).toEqual(["earlier", "slow"]);
    endAttachmentAddition(slow);
  });

  it("appends when nothing was added meanwhile, also after its addition has ended", () => {
    const first = beginAttachmentAddition();
    const second = beginAttachmentAddition();
    endAttachmentAddition(first);
    const held = insertInAddedOrder([item("held")], [item("first")], first);

    expect(ids(insertInAddedOrder(held, [item("second")], second))).toEqual([
      "held",
      "first",
      "second",
    ]);
    endAttachmentAddition(second);
  });
});
