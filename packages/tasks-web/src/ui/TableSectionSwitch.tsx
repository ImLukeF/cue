import { CalendarClockIcon, ClipboardListIcon, CpuIcon, ListTodoIcon } from "lucide-react";

import {
  ToggleGroup,
  ToggleGroupItem,
} from "../../../../apps/web/src/components/ui/toggle-group.tsx";
import type { TableSection } from "../planner/data/preferences.ts";
import { useGT } from "gt-react";
import { HeaderSwitchLabel } from "../planner/ui/HeaderSwitchLabel.tsx";

const VALID_SECTIONS = new Set<TableSection>(["live", "tasks", "workers", "automations", "plan"]);

/**
 * Right-panel switcher: clean Live | Plan tabs. Standalone Tasks pages (hideLive) keep Tasks | Automations | Plan.
 */
export function TableSectionSwitch(props: {
  readonly value: TableSection;
  readonly onChange: (section: TableSection) => void;
  readonly hideLive?: boolean;
}) {
  const gt = useGT();
  const normalizedValue: TableSection =
    !props.hideLive && props.value !== "live" && props.value !== "plan" ? "live" : props.value;

  return (
    <ToggleGroup
      aria-label={props.hideLive ? gt("Tasks, automations, or plan") : gt("Live activity or plan")}
      variant="segmented-outline"
      value={[normalizedValue]}
      onValueChange={(value) => {
        const next = value[0] as TableSection | undefined;
        if (next && VALID_SECTIONS.has(next)) props.onChange(next);
      }}
    >
      {props.hideLive ? (
        <>
          <ToggleGroupItem value="tasks" aria-label={gt("Tasks")} data-track="tasks.section.tasks">
            <HeaderSwitchLabel
              icon={ListTodoIcon}
              label={gt("Tasks")}
              compactBelow="workersHeader"
            />
          </ToggleGroupItem>
          <ToggleGroupItem
            value="automations"
            aria-label={gt("Automations")}
            data-track="tasks.section.automations"
          >
            <HeaderSwitchLabel
              icon={CalendarClockIcon}
              label={gt("Automations")}
              compactBelow="workersHeader"
            />
          </ToggleGroupItem>
          <ToggleGroupItem value="plan" aria-label={gt("Plan")} data-track="tasks.section.plan">
            <HeaderSwitchLabel
              icon={ClipboardListIcon}
              label={gt("Plan")}
              compactBelow="workersHeader"
            />
          </ToggleGroupItem>
        </>
      ) : (
        <>
          <ToggleGroupItem value="live" aria-label={gt("Live")} data-track="tasks.section.live">
            <HeaderSwitchLabel icon={CpuIcon} label={gt("Live")} compactBelow="workersHeader" />
          </ToggleGroupItem>
          <ToggleGroupItem value="plan" aria-label={gt("Plan")} data-track="tasks.section.plan">
            <HeaderSwitchLabel
              icon={ClipboardListIcon}
              label={gt("Plan")}
              compactBelow="workersHeader"
            />
          </ToggleGroupItem>
        </>
      )}
    </ToggleGroup>
  );
}
