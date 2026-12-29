import { storePageUrl } from "@t3tools/client-runtime/app-store";
import { T, useGT, Var } from "gt-react";

import { AppleIcon } from "../Icons";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { QRCodeSvg } from "../ui/qr-code";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const STORE = "App Store";
const STORE_URL = storePageUrl("ios");

export function MobileAppSettingsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("mobile-app")}
      description={gt`Connect to your server from your phone or tablet.`}
      control={<MobileAppStoreButton />}
    />
  );
}

/** Opens the App Store listing, with a QR code to open it on a phone. */
export function MobileAppStoreButton() {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <AppleIcon />
        <T>iPhone and iPad</T>
      </PopoverTrigger>
      <PopoverPopup align="end">
        <div className="flex flex-col items-center gap-3">
          <PopoverTitle>{STORE}</PopoverTitle>
          <p className="text-xs text-muted-foreground">
            <T>Scan with your phone camera.</T>
          </p>
          <div className="rounded-lg bg-white p-1.5">
            <QRCodeSvg
              value={STORE_URL}
              size={128}
              level="M"
              marginSize={1}
              title={gt`${{ store: STORE }} link`}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            render={<a href={STORE_URL} target="_blank" rel="noreferrer noopener" />}
          >
            <T>
              Open <Var>{STORE}</Var>
            </T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
