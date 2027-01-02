// oxlint-disable effecttsgo/node-builtin-import -- exclusive copy and streaming hashes are filesystem boundaries missing from Effect's API.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  ATTACHMENT_UPLOAD_CHUNK_BYTES,
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  AttachmentUploadSigningKeyError,
  type AttachmentCreateUploadUrlInput,
  LARGE_ATTACHMENT_UPLOAD_URL_TTL_MS,
} from "@t3tools/contracts/assets";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { attachmentStoragePaths, resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as ServerConfig from "../config.ts";
import { fileSystemBlockSize } from "../fileSystemBlockSize.ts";
import { inferImageExtension } from "../imageMime.ts";
import * as DocumentText from "../provider/DocumentText.ts";

export const ATTACHMENT_UPLOAD_ROUTE_PREFIX = "/api/attachments/upload";

const PENDING_ATTACHMENT_SWEEP_INTERVAL_MS = 15 * 60_000;
const lastPendingSweepByDirectory = new Map<string, number>();

const AttachmentUploadClaims = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("attachment-upload"),
  type: Schema.Literals(["image", "file"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("image" as const)),
  ),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
});
export type AttachmentUploadClaims = typeof AttachmentUploadClaims.Type;

const attachmentUploadClaimsJson = Schema.fromJsonString(AttachmentUploadClaims);
const decodeAttachmentUploadClaims = Schema.decodeUnknownOption(attachmentUploadClaimsJson);
const encodeAttachmentUploadClaims = Schema.encodeSync(attachmentUploadClaimsJson);

function decodeClaims(encodedPayload: string): AttachmentUploadClaims | null {
  try {
    return Option.getOrNull(decodeAttachmentUploadClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

export const issueAttachmentUploadUrl = Effect.fn("AttachmentUpload.issueUrl")(function* (
  input: AttachmentCreateUploadUrlInput,
) {
  const config = yield* ServerConfig.ServerConfig;
  const nowMs = yield* Clock.currentTimeMillis;
  const previousSweep = lastPendingSweepByDirectory.get(config.attachmentsDir);
  if (
    previousSweep === undefined ||
    nowMs - previousSweep >= PENDING_ATTACHMENT_SWEEP_INTERVAL_MS
  ) {
    lastPendingSweepByDirectory.set(config.attachmentsDir, nowMs);
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    if (swept.deleted > 0) {
      yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
    }
  }

  const attachmentType = input.type ?? "image";
  const name =
    attachmentType === "file" && isSvgAttachment(input) && !/\.svg$/i.test(input.name)
      ? `${input.name}.svg`
      : input.name;
  const attachmentId = createPendingAttachmentId(
    attachmentType === "file" ? attachmentFileExtension(name) : undefined,
  );
  const expiresAt =
    nowMs +
    (input.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES
      ? LARGE_ATTACHMENT_UPLOAD_URL_TTL_MS
      : ATTACHMENT_UPLOAD_URL_TTL_MS);
  const encodedPayload = base64UrlEncode(
    encodeAttachmentUploadClaims({
      version: 1,
      kind: "attachment-upload",
      type: attachmentType,
      attachmentId,
      name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt,
    }),
  );

  const signer = yield* AssetSigner.AssetSigner;
  const signature = yield* signer
    .sign(encodedPayload)
    .pipe(Effect.mapError((cause) => new AttachmentUploadSigningKeyError({ cause })));
  return {
    attachmentId,
    relativeUrl: `${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/${encodedPayload}.${signature}`,
    expiresAt,
  };
});

export const validateAttachmentUploadToken = Effect.fn("AttachmentUpload.validateToken")(function* (
  token: string,
) {
  const [encodedPayload, signature, unexpectedSegment] = token.split(".");
  if (!encodedPayload || !signature || unexpectedSegment) {
    return null;
  }

  const signer = yield* AssetSigner.AssetSigner;
  const verified = yield* signer.verify(encodedPayload, signature).pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to load the attachment upload signing key.", { cause }),
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!verified) {
    return null;
  }

  const claims = decodeClaims(encodedPayload);
  if (!claims || claims.expiresAt <= (yield* Clock.currentTimeMillis)) {
    return null;
  }
  return claims;
});

const LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES = 1024 * 1024 * 1024;

export const FreeDiskBytes = Context.Reference<(directory: string) => Effect.Effect<number>>(
  "t3/assets/AttachmentUpload/FreeDiskBytes",
  {
    defaultValue: () => (directory) =>
      Effect.promise(() =>
        NodeFSP.statfs(directory).then(
          (disk) => disk.bavail * fileSystemBlockSize(disk),
          // A file system that does not report free space must not block uploads.
          () => Number.POSITIVE_INFINITY,
        ),
      ),
  },
);

/** Disk room held for the large uploads in progress, by attachments directory. */
const largeUploadClaimedBytes = new Map<string, number>();
const largeUploadCumulativeClaimedBytes = new Map<string, number>();

/**
 * Holds disk room for a large upload until the scope closes, or gives false when there is none. A
 * send copies the upload into its thread, so callers claim the file twice, less what is stored.
 * The check and the claim are one synchronous step, so two requests cannot take the same room.
 */
const reserveLargeUploadSpace = (directory: string, claimBytes: number) => {
  const claimedBytes = () => largeUploadClaimedBytes.get(directory) ?? 0;
  const cumulativeClaimedBytes = () => largeUploadCumulativeClaimedBytes.get(directory) ?? 0;
  return Effect.acquireRelease(
    Effect.gen(function* () {
      const readFreeDiskBytes = yield* FreeDiskBytes;
      const claimedAtSample = claimedBytes();
      const cumulativeAtSample = cumulativeClaimedBytes();
      const freeBytes = yield* readFreeDiskBytes(directory);
      // An upload active at or reserved during the sample may not show in it, so its claim counts.
      const claimed = claimedAtSample + (cumulativeClaimedBytes() - cumulativeAtSample);
      if (freeBytes < LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES + claimed + claimBytes) {
        return false;
      }
      largeUploadClaimedBytes.set(directory, claimedBytes() + claimBytes);
      largeUploadCumulativeClaimedBytes.set(directory, cumulativeClaimedBytes() + claimBytes);
      return true;
    }),
    (reserved) =>
      Effect.sync(() => {
        if (reserved) largeUploadClaimedBytes.set(directory, claimedBytes() - claimBytes);
      }),
  );
};

export type StoreAttachmentUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly detail: string };

const resolveUploadPaths = Effect.fnUntraced(function* (
  claims: AttachmentUploadClaims,
  partName: string,
) {
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const extension =
    claims.type === "file"
      ? attachmentFileExtension(claims.name)
      : inferImageExtension({ mimeType: claims.mimeType, fileName: claims.name });
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir,
    relativePath: `${claims.attachmentId}${extension}`,
  });
  const partPath = resolveAttachmentRelativePath({ attachmentsDir, relativePath: partName });
  return finalPath && partPath ? { finalPath, partPath } : null;
});

/** Publishing without replacement keeps an upload and its cached text immutable. */
const publishUpload = Effect.fnUntraced(function* (partPath: string, finalPath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.link(partPath, finalPath).pipe(
    Effect.as(true),
    Effect.catch((error) => {
      if (error.reason._tag === "AlreadyExists") return Effect.succeed(false);
      return Effect.tryPromise({
        try: () => NodeFSP.copyFile(partPath, finalPath, NodeFSP.constants.COPYFILE_EXCL),
        catch: (cause) =>
          PlatformError.systemError({
            _tag:
              cause instanceof Error && "code" in cause && cause.code === "EEXIST"
                ? "AlreadyExists"
                : "Unknown",
            module: "FileSystem",
            method: "copyFile",
            pathOrDescriptor: finalPath,
            cause,
          }),
      }).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
    }),
  );
});

/** Writes the body to `partPath` and gives its length, reading no further than past `maxBytes`. */
const writeUploadBody = Effect.fnUntraced(function* (
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
  partPath: string,
  maxBytes: number,
  flag: "w" | "a",
) {
  const fileSystem = yield* FileSystem.FileSystem;
  let receivedBytes = 0;
  yield* Stream.run(
    (body instanceof Uint8Array ? Stream.make(body) : body).pipe(
      Stream.takeWhile((chunk) => {
        receivedBytes += chunk.byteLength;
        return receivedBytes <= maxBytes;
      }),
    ),
    fileSystem.sink(partPath, { flag }),
  );
  return receivedBytes;
});

const persistFailed = (claims: AttachmentUploadClaims) => (cause: unknown) =>
  PlatformError.isPlatformError(cause) &&
  cause.reason.module === "FileSystem" &&
  cause.reason.cause instanceof Error &&
  "code" in cause.reason.cause &&
  cause.reason.cause.code === "ENOSPC"
    ? Effect.succeed(NO_DISK_SPACE)
    : Effect.logError("Failed to persist attachment upload.", {
        attachmentId: claims.attachmentId,
        cause,
      }).pipe(
        Effect.as({
          ok: false,
          status: 500,
          detail: "Failed to persist upload.",
        } satisfies StoreAttachmentUploadResult),
      );

const wrongLength = (receivedBytes: number, expectedBytes: number) =>
  ({
    ok: false,
    status: 400,
    detail: `Body was ${receivedBytes} bytes, expected ${expectedBytes}.`,
  }) satisfies StoreAttachmentUploadResult;

const NO_DISK_SPACE = {
  ok: false,
  status: 507,
  detail: "Not enough disk space for this file.",
} satisfies StoreAttachmentUploadResult;

export const storeAttachmentUpload = Effect.fn("AttachmentUpload.store")(function* (
  claims: AttachmentUploadClaims,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (body instanceof Uint8Array && body.byteLength !== claims.sizeBytes) {
    return wrongLength(body.byteLength, claims.sizeBytes);
  }

  const random = yield* SecureRandom.SecureRandom;
  const paths = yield* resolveUploadPaths(
    claims,
    `${claims.attachmentId}.${yield* random.uuidV4()}.part`,
  );
  if (!paths) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }
  const { finalPath, partPath } = paths;

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.gen(function* () {
    const directory = path.dirname(finalPath);
    // Made first, so a new attachments directory still gets its free space checked.
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    if (
      claims.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
      !(yield* reserveLargeUploadSpace(directory, claims.sizeBytes * 2))
    ) {
      return NO_DISK_SPACE;
    }
    const receivedBytes = yield* writeUploadBody(body, partPath, claims.sizeBytes, "w");
    if (receivedBytes !== claims.sizeBytes) return wrongLength(receivedBytes, claims.sizeBytes);
    if (!(yield* publishUpload(partPath, finalPath))) {
      if (Number((yield* fileSystem.stat(finalPath)).size) !== receivedBytes) {
        return { ok: false, status: 409, detail: "Attachment already uploaded." };
      }
      const hashes = yield* Effect.forEach([partPath, finalPath], (file) =>
        fileSystem.stream(file).pipe(
          Stream.runFold(
            () => NodeCrypto.createHash("sha256"),
            (hash, chunk) => hash.update(chunk),
          ),
          Effect.map((hash) => hash.digest("hex")),
        ),
      );
      if (hashes[0] !== hashes[1]) {
        return { ok: false, status: 409, detail: "Attachment already uploaded." };
      }
    }
    const documents = yield* DocumentText.DocumentText;
    yield* documents.ensure(finalPath);
    return { ok: true } satisfies StoreAttachmentUploadResult;
  }).pipe(
    Effect.scoped,
    Effect.catch(persistFailed(claims)),
    Effect.ensuring(
      fileSystem.remove(partPath, { force: true }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );
});

/** The bytes the chunk at `offset` must have, or null when no chunk starts there. */
export function attachmentChunkLength(
  claims: AttachmentUploadClaims,
  offset: number,
): number | null {
  return Number.isInteger(offset) &&
    offset >= 0 &&
    offset < claims.sizeBytes &&
    offset % ATTACHMENT_UPLOAD_CHUNK_BYTES === 0
    ? Math.min(ATTACHMENT_UPLOAD_CHUNK_BYTES, claims.sizeBytes - offset)
    : null;
}

interface ChunkWriter {
  readonly superseded: Deferred.Deferred<void>;
  readonly done: Deferred.Deferred<void>;
}

const chunkWriters = new Map<string, ChunkWriter>();

/**
 * Holds an upload's part file until the scope closes. A newer holder stops the older one, whose
 * client gave up on it, and starts once the older one has let go of the file.
 */
const takeOverPartFile = (partPath: string) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const writer: ChunkWriter = {
        superseded: yield* Deferred.make<void>(),
        done: yield* Deferred.make<void>(),
      };
      const previous = chunkWriters.get(partPath);
      chunkWriters.set(partPath, writer);
      if (previous) {
        yield* Deferred.succeed(previous.superseded, undefined);
        yield* Deferred.await(previous.done);
      }
      return writer;
    }),
    (writer) =>
      Effect.suspend(() => {
        if (chunkWriters.get(partPath) === writer) chunkWriters.delete(partPath);
        return Deferred.succeed(writer.done, undefined);
      }),
  );

const chunkPartName = (attachmentId: string) => `${attachmentId}.part`;

/**
 * Stores one chunk of an upload and publishes the file with its last one. The client's offset
 * decides where the chunk goes, so sending a chunk again after a lost answer, a broken connection
 * or a server restart replaces whatever part of it had arrived.
 */
export const storeAttachmentChunk = Effect.fn("AttachmentUpload.storeChunk")(function* (
  claims: AttachmentUploadClaims,
  offset: number,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  const chunkBytes = attachmentChunkLength(claims, offset);
  if (chunkBytes === null) {
    return { ok: false, status: 400, detail: "No chunk starts at this offset." };
  }
  const paths = yield* resolveUploadPaths(claims, chunkPartName(claims.attachmentId));
  if (!paths) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }
  const { finalPath, partPath } = paths;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const store = Effect.gen(function* () {
    const directory = path.dirname(finalPath);
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    // The answer to the last chunk was lost, and the client sent it again.
    const published = yield* fileSystem.exists(finalPath);
    if (!published) {
      if (!(yield* reserveLargeUploadSpace(directory, claims.sizeBytes * 2 - offset))) {
        return NO_DISK_SPACE;
      }
      if (offset > 0) {
        const storedBytes = yield* fileSystem.stat(partPath).pipe(
          Effect.map((part) => Number(part.size)),
          Effect.catchIf(
            (error) => error.reason._tag === "NotFound",
            () => Effect.succeed(0),
          ),
        );
        if (storedBytes < offset) {
          return { ok: false, status: 409, detail: "Earlier chunks of this file are missing." };
        }
        yield* fileSystem.truncate(partPath, offset);
      }
      const receivedBytes = yield* writeUploadBody(
        body,
        partPath,
        chunkBytes,
        offset === 0 ? "w" : "a",
      );
      if (receivedBytes !== chunkBytes) return wrongLength(receivedBytes, chunkBytes);
      if (offset + chunkBytes < claims.sizeBytes) {
        return { ok: true } satisfies StoreAttachmentUploadResult;
      }
      yield* publishUpload(partPath, finalPath);
    }
    yield* fileSystem.remove(partPath, { force: true });
    const documents = yield* DocumentText.DocumentText;
    yield* documents.ensure(finalPath);
    return { ok: true } satisfies StoreAttachmentUploadResult;
  });

  return yield* takeOverPartFile(partPath).pipe(
    Effect.flatMap((writer) =>
      Effect.raceFirst(
        store,
        Effect.as(Deferred.await(writer.superseded), {
          ok: false,
          status: 409,
          detail: "A newer request sends this chunk.",
        } satisfies StoreAttachmentUploadResult),
      ),
    ),
    Effect.scoped,
    Effect.catch(persistFailed(claims)),
  );
});

export const deletePendingAttachment = Effect.fn("AttachmentUpload.deletePending")(function* (
  attachmentId: string,
) {
  if (parseThreadSegmentFromAttachmentId(attachmentId) !== PENDING_ATTACHMENT_THREAD_SEGMENT) {
    return;
  }

  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const partPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: chunkPartName(attachmentId),
  });
  if (partPath) {
    yield* takeOverPartFile(partPath).pipe(
      Effect.andThen(fileSystem.remove(partPath, { force: true })),
      Effect.scoped,
      Effect.ignore,
    );
  }
  const attachmentPath = resolveAttachmentPathById({
    attachmentsDir: config.attachmentsDir,
    attachmentId,
  });
  if (!attachmentPath) {
    return;
  }

  yield* Effect.forEach(
    attachmentStoragePaths(attachmentPath),
    (path) => fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
    { discard: true },
  );
});
