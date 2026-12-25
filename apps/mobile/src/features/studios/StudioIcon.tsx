import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { View } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";

/** The Studio's own icon, or the shared Studio mark while it has none. */
export function StudioIcon({ studio }: { readonly studio: EnvironmentProject }) {
  if (studio.projectIcon || studio.faviconPath) {
    return (
      <ProjectFavicon
        environmentId={studio.environmentId}
        projectTitle={studio.title}
        workspaceRoot={studio.workspaceRoot}
        faviconPath={studio.faviconPath}
        projectIcon={studio.projectIcon}
        size={36}
      />
    );
  }
  return (
    <View className="size-9 items-center justify-center rounded-xl bg-primary/15">
      <SymbolView
        name="square.stack.3d.up"
        size={18}
        tintColorClassName="accent-primary-text"
        type="monochrome"
      />
    </View>
  );
}
