import type { StudioUpload } from "@t3tools/client-runtime/studio-files";

import { removeDocumentPickerCacheFiles } from "../../lib/composerImages";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";

/** Files the user picked, handed to `use` while their cache copies exist. */
export async function pickStudioFiles(
  use: (files: ReadonlyArray<StudioUpload>) => Promise<void>,
): Promise<void> {
  const [{ getDocumentAsync }, { File }] = await Promise.all([
    import("expo-document-picker"),
    import("expo-file-system"),
  ]);
  const endHandoff = beginForegroundHandoff();
  // FileSystem may not read provider URIs directly, so the picker makes a readable copy.
  const picked = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true }).finally(
    endHandoff,
  );
  if (picked.canceled) return;
  try {
    await use(
      picked.assets.map((asset) => {
        const file = new File(asset.uri);
        return { name: asset.name, size: asset.size ?? file.size, readBase64: () => file.base64() };
      }),
    );
  } finally {
    await removeDocumentPickerCacheFiles(picked.assets.map((asset) => asset.uri));
  }
}
