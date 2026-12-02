import type { ReactNode } from "react";
import { useGT } from "gt-react";

import { MobileAppStoreButtons } from "./MobileAppSettingsRow";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/**
 * Phones reach Cue through the T3 Code app: pair it with a one-time link, on the
 * same Wi-Fi or anywhere over Tailscale.
 */
export function CueConnectSettings(props: { readonly pairButton: ReactNode }) {
  const gt = useGT();
  return (
    <SettingsSection id="cue-connect" title={gt("Cue Connect")}>
      <SettingsRow
        title={gt("1. Get the T3 Code mobile app")}
        description={gt("Cue is wire-compatible with the official T3 Code app on your phone.")}
        control={<MobileAppStoreButtons />}
      />
      <SettingsRow
        title={gt("2. Pair your phone")}
        description={gt(
          "Tap Pair phone, then Show link under Authorized clients, and scan the QR code with the T3 Code app. Your phone needs to be on the same Wi-Fi as this Mac.",
        )}
        control={props.pairButton}
      />
      <SettingsRow
        title={gt("3. Use it anywhere")}
        description={gt(
          "Turn on Tailscale on this Mac and your phone, then pair again. Your phone can then reach Cue from anywhere.",
        )}
      />
    </SettingsSection>
  );
}
