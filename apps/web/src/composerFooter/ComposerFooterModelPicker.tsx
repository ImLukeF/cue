import type { ComponentProps } from "react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { productSurface } from "../product/productFlags";
import { cn } from "../lib/utils";
import { COMPOSER_MODEL_PICKER_TRIGGER_CLASS } from "./composerLookStyles";

/**
 * Upstream's model picker for the composer. Keeps the provider icon + model name
 * (without repeating the provider name as text) in the Cue footer style.
 */
export function ComposerFooterModelPicker(props: ComponentProps<typeof ProviderModelPicker>) {
  if (productSurface("composerFooter") !== "cue") return <ProviderModelPicker {...props} />;
  return (
    <ProviderModelPicker
      {...props}
      triggerClassName={cn(COMPOSER_MODEL_PICKER_TRIGGER_CLASS, props.triggerClassName, "ms-0")}
    />
  );
}
