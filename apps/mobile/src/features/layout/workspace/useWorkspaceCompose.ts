import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";

export function useWorkspaceCompose() {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const selectedTab = useWorkspaceTabsSelector((state) => state.selectedTab);
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  if (!workspace) return null;
  if (selectedTab === "studios" && !workspace.settingsOpen) {
    return {
      label: gt`New Studio`,
      onPress: () => navigation.navigate("NewStudio"),
    } as const;
  }
  return { label: gt`New chat`, onPress: startNewTask } as const;
}
