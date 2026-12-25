import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";

export function StudioOverflowMenu(props: {
  readonly accessibilityLabel: string;
  readonly actions: MenuProps["actions"];
  readonly onSelect: (action: string) => void;
}) {
  return (
    <Menu
      actions={props.actions}
      onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        className="size-11 items-center justify-center active:opacity-70"
      >
        <SymbolView
          name="ellipsis"
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </Menu>
  );
}
