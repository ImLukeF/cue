import ExpoModulesCore
import Foundation
import Intents
import Security

public final class T3ShareBridgeModule: Module {
  private static let targetsFileName = "cue-share-targets.json"
  private static let handoffFileName = "cue-share-handoff.json"
  #if targetEnvironment(simulator)
  private static let simulatorCredentialsFileName = "cue-share-credentials.sim.json"
  #endif
  private static let keychainService = "t3.cue.share.credentials"
  private static let keychainAccount = "active-environments"

  private var appGroupId: String? {
    guard let bundleId = Bundle.main.bundleIdentifier, !bundleId.isEmpty else {
      return nil
    }
    return "group.\(bundleId)"
  }

  private var containerURL: URL? {
    guard let appGroupId else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)
  }

  private func keychainBaseQuery() -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.keychainService,
      kSecAttrAccount as String: Self.keychainAccount,
    ]
    if let accessGroup = resolvedKeychainAccessGroup() {
      query[kSecAttrAccessGroup as String] = accessGroup
    }
    return query
  }

  private func resolvedKeychainAccessGroup() -> String? {
    if let configured = Bundle.main.object(forInfoDictionaryKey: "CueKeychainAccessGroup") as? String,
       !configured.isEmpty {
      return configured
    }
    return nil
  }

  public func definition() -> ModuleDefinition {
    Name("T3ShareBridge")

    AsyncFunction("publishShareTargets") { (json: String) -> Bool in
      guard let container = self.containerURL,
            let data = json.data(using: .utf8) else {
        return false
      }
      let targetURL = container.appendingPathComponent(Self.targetsFileName)
      do {
        try data.write(
          to: targetURL,
          options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
        return true
      } catch {
        return false
      }
    }

    AsyncFunction("publishShareCredentials") { (json: String) -> Bool in
      guard let data = json.data(using: .utf8) else {
        return false
      }
      var deleteQuery = self.keychainBaseQuery()
      SecItemDelete(deleteQuery as CFDictionary)

      var addQuery = self.keychainBaseQuery()
      addQuery[kSecValueData as String] = data
      addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      #if targetEnvironment(simulator)
      // Unsigned Simulator builds strip keychain-access-groups entitlements, so mirror credentials
      // into the Simulator App Group container so the Share Extension can exercise direct HTTP send.
      if let container = self.containerURL {
        let simURL = container.appendingPathComponent(Self.simulatorCredentialsFileName)
        try? data.write(
          to: simURL,
          options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
      }
      #endif
      let status = SecItemAdd(addQuery as CFDictionary, nil)
      if status == errSecMissingEntitlement {
        // Fallback for personal-team builds without shared keychain-access-groups.
        deleteQuery.removeValue(forKey: kSecAttrAccessGroup as String)
        SecItemDelete(deleteQuery as CFDictionary)
        addQuery.removeValue(forKey: kSecAttrAccessGroup as String)
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
      }
      return status == errSecSuccess
    }

    AsyncFunction("clearShareCredentials") { () -> Bool in
      let query = self.keychainBaseQuery()
      let status = SecItemDelete(query as CFDictionary)
      #if targetEnvironment(simulator)
      if let container = self.containerURL {
        let simURL = container.appendingPathComponent(Self.simulatorCredentialsFileName)
        try? FileManager.default.removeItem(at: simURL)
      }
      #endif
      return status == errSecSuccess || status == errSecItemNotFound
    }

    AsyncFunction("donateThreadSuggestion") { (threadId: String, title: String, subtitle: String?, environmentId: String) -> Bool in
      let conversationId = "cue:thread:\(environmentId):\(threadId)"
      let handle = INPersonHandle(value: conversationId, type: .unknown)
      let displayName = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Cue Thread" : title
      let recipient = INPerson(
        personHandle: handle,
        nameComponents: nil,
        displayName: displayName,
        image: nil,
        contactIdentifier: nil,
        customIdentifier: conversationId
      )
      let groupName = subtitle.flatMap { value -> INSpeakableString? in
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : INSpeakableString(spokenPhrase: trimmed)
      } ?? INSpeakableString(spokenPhrase: displayName)

      let intent = INSendMessageIntent(
        recipients: [recipient],
        outgoingMessageType: .outgoingMessageText,
        content: nil,
        speakableGroupName: groupName,
        conversationIdentifier: conversationId,
        serviceName: "Cue",
        sender: nil,
        attachments: nil
      )
      let interaction = INInteraction(intent: intent, response: nil)
      interaction.direction = .outgoing
      interaction.groupIdentifier = conversationId
      interaction.donate { _ in }
      return true
    }

    AsyncFunction("consumeShareHandoff") { () -> String? in
      guard let container = self.containerURL else {
        return nil
      }
      let handoffURL = container.appendingPathComponent(Self.handoffFileName)
      guard FileManager.default.fileExists(atPath: handoffURL.path) else {
        return nil
      }
      defer {
        try? FileManager.default.removeItem(at: handoffURL)
      }
      guard let data = try? Data(contentsOf: handoffURL) else {
        return nil
      }
      return String(data: data, encoding: .utf8)
    }
  }
}
