import type { ComponentProps } from "react";
import { ChevronUpIcon } from "lucide-react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { productSurface } from "../product/productFlags";
import { cn } from "../lib/utils";
import { COMPOSER_MODEL_PICKER_TRIGGER_CLASS } from "./composerLookStyles";

/**
 * Upstream's model picker for the composer. Keeps the provider icon + model name
 * (without repeating the provider name as text) in the Cue footer style, aligned
 * to the trigger's start edge above the left-side Cue control row.
 */
export function ComposerFooterModelPicker(props: ComponentProps<typeof ProviderModelPicker>) {
  if (productSurface("composerFooter") !== "cue") return <ProviderModelPicker {...props} />;
  return (
    <ProviderModelPicker
      {...props}
      popupAlign="start"
      triggerClassName={cn(COMPOSER_MODEL_PICKER_TRIGGER_CLASS, props.triggerClassName, "ms-0")}
      triggerSuffix={
        <>
          {props.triggerSuffix}
          <ChevronUpIcon
            aria-hidden="true"
            data-cue-model-picker-chevron=""
            className="size-3.5 shrink-0 opacity-65 transition-transform duration-150 group-data-popup-open/model-trigger:rotate-180 group-data-popup-open/model-trigger:opacity-100"
          />
        </>
      }
    />
  );
}
