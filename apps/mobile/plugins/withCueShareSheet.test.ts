import { describe, expect, it } from "vite-plus/test";
import withCueShareSheet from "./withCueShareSheet.cjs";

const { patchExtensionEntitlements, patchExtensionInfoPlist } = withCueShareSheet as unknown as {
  patchExtensionInfoPlist: (source: string, opts: { keychainAccessGroup: string | null }) => string;
  patchExtensionEntitlements: (
    source: string,
    opts: { keychainAccessGroup: string | null },
  ) => string;
};

describe("withCueShareSheet", () => {
  it("adds INSendMessageIntent, ATS, keychain group, and speech descriptions to Info.plist", () => {
    const input = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionAttributes</key>
    <dict>
      <key>NSExtensionActivationRule</key>
      <string>TRUEPREDICATE</string>
    </dict>
  </dict>
</dict>
</plist>`;

    const patched = patchExtensionInfoPlist(input, {
      keychainAccessGroup: "$(AppIdentifierPrefix)com.t3tools.cue",
    });

    expect(patched).toContain("<key>IntentsSupported</key>");
    expect(patched).toContain("<string>INSendMessageIntent</string>");
    expect(patched).toContain("<key>CueKeychainAccessGroup</key>");
    expect(patched).toContain("$(AppIdentifierPrefix)com.t3tools.cue");
    expect(patched).toContain("<key>NSAppTransportSecurity</key>");
    expect(patched).toContain("<key>NSMicrophoneUsageDescription</key>");
    expect(patched).toContain("<key>NSSpeechRecognitionUsageDescription</key>");
    // Idempotent on second run.
    expect(
      patchExtensionInfoPlist(patched, {
        keychainAccessGroup: "$(AppIdentifierPrefix)com.t3tools.cue",
      }),
    ).toBe(patched);
  });

  it("adds shared keychain-access-groups to extension entitlements", () => {
    const input = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array>
    <string>group.com.t3tools.cue</string>
  </array>
</dict>
</plist>`;

    const patched = patchExtensionEntitlements(input, {
      keychainAccessGroup: "$(AppIdentifierPrefix)com.t3tools.cue",
    });

    expect(patched).toContain("<key>keychain-access-groups</key>");
    expect(patched).toContain("<string>$(AppIdentifierPrefix)com.t3tools.cue</string>");
    expect(
      patchExtensionEntitlements(patched, {
        keychainAccessGroup: "$(AppIdentifierPrefix)com.t3tools.cue",
      }),
    ).toBe(patched);
  });
});
