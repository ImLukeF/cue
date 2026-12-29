import type { ReactNode } from "react";
import { useGT } from "gt-react";

import { isProductFeatureShown } from "../../product/productFlags";
import { MobileAppStoreButton } from "./MobileAppSettingsRow";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/**
 * Phones reach Cue through its iPhone app: pair it with a one-time link, on the
 * same Wi-Fi or anywhere over Tailscale.
 */
export function CueConnectSettings(props: { readonly pairButton: ReactNode }) {
  const gt = useGT();
  const inStore = isProductFeatureShown("mobileApp");
  return (
    <SettingsSection id="cue-connect" title={gt`Cue Connect`}>
      <SettingsRow
        title={gt`1. Get the Cue app`}
        description={inStore ? gt`For iPhone and iPad.` : gt`Coming soon to the App Store.`}
        control={inStore ? <MobileAppStoreButton /> : null}
      />
      <SettingsRow
        title={gt`2. Pair your phone`}
        description={gt`Tap Pair phone, then Show link under Clients, and scan the QR code with the Cue app. Your phone needs to be on the same Wi-Fi as this Mac.`}
        control={props.pairButton}
      />
      <SettingsRow
        title={gt`3. Use it anywhere`}
        description={gt`Turn on Tailscale on this Mac and your phone, then pair again. Your phone can then reach Cue from anywhere.`}
      />
    </SettingsSection>
  );
}
