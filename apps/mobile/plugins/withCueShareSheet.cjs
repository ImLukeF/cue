"use strict";

// Runs after expo-sharing generates the iOS share extension target (register before expo-sharing).
// Replaces the redirect-only ShareIntoViewController with Cue's floating SwiftUI Share Sheet,
// adds INSendMessageIntent support for iOS contact-row thread suggestions, and aligns App Transport
// Security + shared Keychain access groups with the host app.

const fs = require("fs");
const path = require("path");
const { withDangerousMod, withInfoPlist } = require("expo/config-plugins");

const TARGET_NAME = "expo-sharing-extension";
const TEMPLATE_SWIFT_PATH = path.join(
  __dirname,
  "share-extension",
  "ShareIntoViewController.swift",
);

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function patchExtensionInfoPlist(source, { keychainAccessGroup }) {
  let next = source;

  // Add IntentsSupported (INSendMessageIntent) under NSExtensionAttributes if absent.
  if (!next.includes("<key>IntentsSupported</key>")) {
    const extensionAttributesPattern = /(<key>NSExtensionAttributes<\/key>\s*<dict>)/;
    if (extensionAttributesPattern.test(next)) {
      next = next.replace(
        extensionAttributesPattern,
        `$1\n\t\t\t<key>IntentsSupported</key>\n\t\t\t<array>\n\t\t\t\t<string>INSendMessageIntent</string>\n\t\t\t</array>`,
      );
    }
  }

  const rootInsertions = [];
  if (!next.includes("<key>CueKeychainAccessGroup</key>") && keychainAccessGroup) {
    rootInsertions.push(
      `\t<key>CueKeychainAccessGroup</key>\n\t<string>${escapeXml(keychainAccessGroup)}</string>`,
    );
  }
  if (!next.includes("<key>NSAppTransportSecurity</key>")) {
    rootInsertions.push(
      `\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>`,
    );
  }
  if (!next.includes("<key>NSMicrophoneUsageDescription</key>")) {
    rootInsertions.push(
      `\t<key>NSMicrophoneUsageDescription</key>\n\t<string>Allow Cue to use your microphone for voice dictation in the share sheet.</string>`,
    );
  }
  if (!next.includes("<key>NSSpeechRecognitionUsageDescription</key>")) {
    rootInsertions.push(
      `\t<key>NSSpeechRecognitionUsageDescription</key>\n\t<string>Allow Cue to transcribe your voice in the share sheet.</string>`,
    );
  }

  if (rootInsertions.length > 0) {
    const closingDictIndex = next.lastIndexOf("</dict>");
    if (closingDictIndex !== -1) {
      next =
        next.slice(0, closingDictIndex) +
        rootInsertions.join("\n") +
        "\n" +
        next.slice(closingDictIndex);
    }
  }

  return next;
}

function patchExtensionEntitlements(source, { keychainAccessGroup }) {
  if (!keychainAccessGroup || source.includes("<key>keychain-access-groups</key>")) {
    return source;
  }
  const closingDictIndex = source.lastIndexOf("</dict>");
  if (closingDictIndex === -1) {
    return source;
  }
  const insertion = `\t<key>keychain-access-groups</key>\n\t<array>\n\t\t<string>${escapeXml(keychainAccessGroup)}</string>\n\t</array>\n`;
  return source.slice(0, closingDictIndex) + insertion + source.slice(closingDictIndex);
}

function withCueShareSheet(config) {
  const iosBundleId = config.ios?.bundleIdentifier;
  const keychainAccessGroup = iosBundleId ? `$(AppIdentifierPrefix)${iosBundleId}` : null;

  // Expose the shared keychain group to the host app's Info.plist so T3ShareBridgeModule uses the exact same group.
  let nextConfig = withInfoPlist(config, (cfg) => {
    if (keychainAccessGroup) {
      cfg.modResults.CueKeychainAccessGroup = keychainAccessGroup;
    }
    if (!cfg.modResults.NSSpeechRecognitionUsageDescription) {
      cfg.modResults.NSSpeechRecognitionUsageDescription =
        "Allow Cue to transcribe your voice for dictation.";
    }
    return cfg;
  });

  nextConfig = withDangerousMod(nextConfig, [
    "ios",
    (cfg) => {
      const targetDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME);
      const swiftDest = path.join(targetDir, "ShareIntoViewController.swift");
      const plistPath = path.join(targetDir, "Info.plist");
      const entitlementsPath = path.join(targetDir, `${TARGET_NAME}.entitlements`);

      if (!fs.existsSync(targetDir) || !fs.existsSync(plistPath)) {
        throw new Error(
          `${TARGET_NAME} was not generated. Register withCueShareSheet before expo-sharing.`,
        );
      }

      fs.copyFileSync(TEMPLATE_SWIFT_PATH, swiftDest);

      const plistSource = fs.readFileSync(plistPath, "utf8");
      const updatedPlist = patchExtensionInfoPlist(plistSource, { keychainAccessGroup });
      if (updatedPlist !== plistSource) {
        fs.writeFileSync(plistPath, updatedPlist);
      }

      if (fs.existsSync(entitlementsPath)) {
        const entSource = fs.readFileSync(entitlementsPath, "utf8");
        const updatedEnt = patchExtensionEntitlements(entSource, { keychainAccessGroup });
        if (updatedEnt !== entSource) {
          fs.writeFileSync(entitlementsPath, updatedEnt);
        }
      }

      return cfg;
    },
  ]);

  return nextConfig;
}

withCueShareSheet.patchExtensionInfoPlist = patchExtensionInfoPlist;
withCueShareSheet.patchExtensionEntitlements = patchExtensionEntitlements;

module.exports = withCueShareSheet;
