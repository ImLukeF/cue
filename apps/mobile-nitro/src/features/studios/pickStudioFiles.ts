import type { StudioUpload } from "@t3tools/client-runtime/studio-files";
import { T3UIKit } from "app-t3uikit";
import * as Base64 from "effect/encoding/Base64";

import { t3Platform } from "../../platform/native.ts";
import { discardAttachmentFiles } from "../../state/attachmentCache.ts";

let picker: T3UIKit | undefined;

/** Files the user picked, handed to `use` with the names it could not copy. */
export async function pickStudioFiles(
  use: (files: ReadonlyArray<StudioUpload>, unreadable: ReadonlyArray<string>) => Promise<void>,
): Promise<void> {
  picker ??= new T3UIKit();
  const picked = await picker.pickDocuments({
    selectionLimit: 0,
    includeVideos: false,
    // No image fits these, so the native importer keeps every picture's own bytes.
    maxImageBytes: 1,
    maxImageEdge: 0,
    imageMimeTypes: [],
    maxVideoBytes: 0,
    shutterLabel: "",
    recordingLabel: "",
    startVideoLabel: "",
    stopVideoLabel: "",
  });
  try {
    if (picked.attachments.length === 0 && picked.failedNames.length === 0) return;
    await use(
      picked.attachments.map((file) => ({
        name: file.name,
        size: file.sizeBytes,
        readBase64: async () =>
          Base64.encode(new Uint8Array(await t3Platform().readCacheFileBytes(file.path))),
      })),
      picked.failedNames,
    );
  } finally {
    discardAttachmentFiles(picked.attachments);
  }
}
