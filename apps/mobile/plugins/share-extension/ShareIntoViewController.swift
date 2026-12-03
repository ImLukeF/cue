import AVFoundation
import Combine
import CryptoKit
import ImageIO
import Intents
import LinkPresentation
import Security
import Speech
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Models

private struct CueShareEnvironmentTarget: Codable, Hashable {
  let environmentId: String
  let label: String
}

private struct CueShareProjectTarget: Codable, Hashable, Identifiable {
  let environmentId: String
  let projectId: String
  let title: String

  var id: String { "\(environmentId)::\(projectId)" }
}

private struct CueShareThreadTarget: Codable, Hashable, Identifiable {
  let environmentId: String
  let projectId: String
  let threadId: String
  let title: String
  let projectTitle: String?
  let updatedAt: String?

  var id: String { "\(environmentId)::\(threadId)" }
}

private struct CueShareTargetsDocument: Codable {
  let version: Int
  let defaultEnvironmentId: String?
  let environments: [CueShareEnvironmentTarget]
  let projects: [CueShareProjectTarget]
  let threads: [CueShareThreadTarget]
}

private struct CueShareDpopKeyJwk: Codable {
  let kty: String
  let crv: String
  let x: String
  let y: String
  let d: String
}

private struct CueShareCredentialRecord: Codable {
  let environmentId: String
  let httpOrigin: String
  let authMethod: String
  let token: String
  let dpopKey: CueShareDpopKeyJwk?
}

private struct CueShareCredentialsDocument: Codable {
  let version: Int
  let credentials: [CueShareCredentialRecord]
}

private enum CueShareDestination: Hashable {
  case newThread(project: CueShareProjectTarget)
  case existingThread(thread: CueShareThreadTarget)

  var environmentId: String {
    switch self {
    case .newThread(let project):
      return project.environmentId
    case .existingThread(let thread):
      return thread.environmentId
    }
  }

  var displayLabel: String {
    switch self {
    case .newThread(let project):
      return project.title
    case .existingThread(let thread):
      return thread.title
    }
  }
}

private struct CueLoadedAttachment: Identifiable {
  enum Kind {
    case image(thumbnail: UIImage)
    case file
  }

  let id = UUID()
  let kind: Kind
  let name: String
  let mimeType: String
  let data: Data
}

private struct CueLoadedLink {
  let url: URL
  var title: String?
  var subtitle: String?
  var thumbnail: UIImage?
}

private struct CueShareHandoffFile: Codable {
  let name: String
  let mimeType: String
  let relativePath: String
  let sizeBytes: Int
  let isImage: Bool
}

private struct CueShareHandoffPayload: Codable {
  let version: Int
  let createdAt: String
  let promptText: String
  let sharedUrl: String?
  let sharedText: String?
  let environmentId: String?
  let projectId: String?
  let threadId: String?
  let files: [CueShareHandoffFile]
}

// MARK: - App Group + Keychain Storage

private enum CueShareStorage {
  static let targetsFileName = "cue-share-targets.json"
  static let handoffFileName = "cue-share-handoff.json"
  #if targetEnvironment(simulator)
  static let simulatorCredentialsFileName = "cue-share-credentials.sim.json"
  #endif
  static let handoffFilesDir = "ShareHandoff"
  static let keychainService = "t3.cue.share.credentials"
  static let keychainAccount = "active-environments"

  static func containerURL(appGroupId: String) -> URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)
  }

  static func loadTargets(appGroupId: String) -> CueShareTargetsDocument? {
    guard let container = containerURL(appGroupId: appGroupId) else { return nil }
    let fileURL = container.appendingPathComponent(targetsFileName)
    guard let data = try? Data(contentsOf: fileURL) else { return nil }
    return try? JSONDecoder().decode(CueShareTargetsDocument.self, from: data)
  }

  static func loadCredentials(appGroupId: String) -> CueShareCredentialsDocument? {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let accessGroup = Bundle.main.object(forInfoDictionaryKey: "CueKeychainAccessGroup") as? String,
       !accessGroup.isEmpty {
      query[kSecAttrAccessGroup as String] = accessGroup
    }
    var item: CFTypeRef?
    var status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecMissingEntitlement || status == errSecItemNotFound {
      query.removeValue(forKey: kSecAttrAccessGroup as String)
      status = SecItemCopyMatching(query as CFDictionary, &item)
    }
    if status == errSecSuccess,
       let data = item as? Data,
       let decoded = try? JSONDecoder().decode(CueShareCredentialsDocument.self, from: data) {
      return decoded
    }
    #if targetEnvironment(simulator)
    if let container = containerURL(appGroupId: appGroupId) {
      let simURL = container.appendingPathComponent(simulatorCredentialsFileName)
      if let data = try? Data(contentsOf: simURL),
         let decoded = try? JSONDecoder().decode(CueShareCredentialsDocument.self, from: data) {
        return decoded
      }
    }
    #endif
    return nil
  }

  static func stageHandoff(
    appGroupId: String,
    promptText: String,
    sharedUrl: URL?,
    sharedText: String?,
    destination: CueShareDestination?,
    attachments: [CueLoadedAttachment]
  ) -> Bool {
    guard let container = containerURL(appGroupId: appGroupId) else { return false }
    let batchId = UUID().uuidString
    let dirURL = container.appendingPathComponent(handoffFilesDir, isDirectory: true)
      .appendingPathComponent(batchId, isDirectory: true)

    var stagedFiles: [CueShareHandoffFile] = []
    if !attachments.isEmpty {
      try? FileManager.default.createDirectory(at: dirURL, withIntermediateDirectories: true)
      for attachment in attachments {
        let safeName = attachment.name.replacingOccurrences(of: "/", with: "_")
        let destURL = dirURL.appendingPathComponent("\(UUID().uuidString)-\(safeName)")
        do {
          try attachment.data.write(
            to: destURL,
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
          )
          let relativePath = "\(handoffFilesDir)/\(batchId)/\(destURL.lastPathComponent)"
          let isImage: Bool
          if case .image = attachment.kind { isImage = true } else { isImage = false }
          stagedFiles.append(
            CueShareHandoffFile(
              name: attachment.name,
              mimeType: attachment.mimeType,
              relativePath: relativePath,
              sizeBytes: attachment.data.count,
              isImage: isImage
            )
          )
        } catch {
          continue
        }
      }
    }

    let envId: String?
    let projectId: String?
    let threadId: String?
    switch destination {
    case .newThread(let project):
      envId = project.environmentId
      projectId = project.projectId
      threadId = nil
    case .existingThread(let thread):
      envId = thread.environmentId
      projectId = thread.projectId
      threadId = thread.threadId
    case nil:
      envId = nil
      projectId = nil
      threadId = nil
    }

    let payload = CueShareHandoffPayload(
      version: 1,
      createdAt: ISO8601DateFormatter().string(from: Date()),
      promptText: promptText,
      sharedUrl: sharedUrl?.absoluteString,
      sharedText: sharedText,
      environmentId: envId,
      projectId: projectId,
      threadId: threadId,
      files: stagedFiles
    )

    guard let encoded = try? JSONEncoder().encode(payload) else { return false }
    let handoffURL = container.appendingPathComponent(handoffFileName)
    do {
      try encoded.write(
        to: handoffURL,
        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
      )
      return true
    } catch {
      return false
    }
  }
}

// MARK: - Direct HTTP Client (Bearer + RFC 9449 DPoP)

private enum CueShareClientError: LocalizedError {
  case missingCredential
  case invalidEndpoint
  case serverRejected(status: Int)
  case network(String)

  var errorDescription: String? {
    switch self {
    case .missingCredential:
      return "Open Cue once to sync this environment."
    case .invalidEndpoint:
      return "Invalid environment address."
    case .serverRejected(let status):
      return "Server returned HTTP \(status)."
    case .network(let message):
      return message
    }
  }
}

private enum CueShareClient {
  private struct SendAttachmentBody: Encodable {
    let type: String
    let name: String
    let mimeType: String
    let sizeBytes: Int
    let dataUrl: String
  }

  private struct SendRequestBody: Encodable {
    let commandId: String
    let threadId: String?
    let projectId: String?
    let text: String
    let attachments: [SendAttachmentBody]?
  }

  static func send(
    credential: CueShareCredentialRecord,
    destination: CueShareDestination,
    text: String,
    attachments: [CueLoadedAttachment]
  ) async throws {
    let trimmedOrigin = credential.httpOrigin.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let endpointURL = URL(string: "\(trimmedOrigin)/api/share/send") else {
      throw CueShareClientError.invalidEndpoint
    }

    var request = URLRequest(url: endpointURL)
    request.httpMethod = "POST"
    request.timeoutInterval = 25
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")

    if credential.authMethod == "dpop", let dpopKey = credential.dpopKey {
      let proof = try makeDpopProof(
        method: "POST",
        htu: endpointURL.absoluteString,
        accessToken: credential.token,
        jwk: dpopKey
      )
      request.setValue("DPoP \(credential.token)", forHTTPHeaderField: "Authorization")
      request.setValue(proof, forHTTPHeaderField: "DPoP")
    } else {
      request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
    }

    let encodedAttachments: [SendAttachmentBody] = attachments.map { item in
      let isImage: Bool
      if case .image = item.kind { isImage = true } else { isImage = false }
      let base64 = item.data.base64EncodedString()
      return SendAttachmentBody(
        type: isImage ? "image" : "file",
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.data.count,
        dataUrl: "data:\(item.mimeType);base64,\(base64)"
      )
    }

    let threadId: String?
    let projectId: String?
    switch destination {
    case .newThread(let project):
      threadId = nil
      projectId = project.projectId
    case .existingThread(let thread):
      threadId = thread.threadId
      projectId = nil
    }

    let body = SendRequestBody(
      commandId: UUID().uuidString,
      threadId: threadId,
      projectId: projectId,
      text: text,
      attachments: encodedAttachments.isEmpty ? nil : encodedAttachments
    )
    request.httpBody = try JSONEncoder().encode(body)

    let (_, response): (Data, URLResponse)
    do {
      (_, response) = try await URLSession.shared.data(for: request)
    } catch {
      throw CueShareClientError.network(error.localizedDescription)
    }

    guard let http = response as? HTTPURLResponse else {
      throw CueShareClientError.network("No response from server.")
    }
    guard (200...299).contains(http.statusCode) else {
      throw CueShareClientError.serverRejected(status: http.statusCode)
    }
  }

  private static func base64UrlEncode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  private static func base64UrlDecode(_ value: String) -> Data? {
    var base64 = value
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let remainder = base64.count % 4
    if remainder > 0 {
      base64.append(String(repeating: "=", count: 4 - remainder))
    }
    return Data(base64Encoded: base64)
  }

  private static func makeDpopProof(
    method: String,
    htu: String,
    accessToken: String,
    jwk: CueShareDpopKeyJwk
  ) throws -> String {
    guard let privateBytes = base64UrlDecode(jwk.d) else {
      throw CueShareClientError.missingCredential
    }
    let privateKey = try P256.Signing.PrivateKey(rawRepresentation: privateBytes)

    let headerObj: [String: Any] = [
      "typ": "dpop+jwt",
      "alg": "ES256",
      "jwk": [
        "kty": jwk.kty,
        "crv": jwk.crv,
        "x": jwk.x,
        "y": jwk.y,
      ],
    ]
    let athDigest = SHA256.hash(data: Data(accessToken.utf8))
    let payloadObj: [String: Any] = [
      "htm": method,
      "htu": htu,
      "jti": UUID().uuidString,
      "iat": Int(Date().timeIntervalSince1970),
      "ath": base64UrlEncode(Data(athDigest)),
    ]

    let headerData = try JSONSerialization.data(withJSONObject: headerObj, options: [])
    let payloadData = try JSONSerialization.data(withJSONObject: payloadObj, options: [])
    let signingInput = "\(base64UrlEncode(headerData)).\(base64UrlEncode(payloadData))"
    let signature = try privateKey.signature(for: Data(signingInput.utf8))
    return "\(signingInput).\(base64UrlEncode(signature.rawRepresentation))"
  }
}

// MARK: - Inline DotScope Dictation Engine

@MainActor
private final class CueShareDictationController: ObservableObject {
  @Published var isRecording = false
  @Published var levels: [Double] = Array(repeating: 0, count: 32)
  @Published var unavailableMessage: String?

  private var audioEngine: AVAudioEngine?
  private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
  private var recognitionTask: SFSpeechRecognitionTask?
  private var basePromptText = ""
  private var onTranscriptUpdate: ((String) -> Void)?

  func toggle(currentText: String, onUpdate: @escaping (String) -> Void) {
    if isRecording {
      stop()
      return
    }
    basePromptText = currentText
    onTranscriptUpdate = onUpdate
    start()
  }

  private func start() {
    unavailableMessage = nil
    let hasMicPermission: Bool
    if #available(iOS 17.0, *) {
      hasMicPermission = AVAudioApplication.shared.recordPermission == .granted
    } else {
      hasMicPermission = AVAudioSession.sharedInstance().recordPermission == .granted
    }
    guard SFSpeechRecognizer.authorizationStatus() == .authorized,
          hasMicPermission else {
      unavailableMessage = "Use the keyboard mic or allow Speech & Mic access in Cue."
      return
    }
    guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
      unavailableMessage = "Speech recognition is temporarily unavailable."
      return
    }

    let engine = AVAudioEngine()
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition

    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
      try session.setActive(true, options: .notifyOthersOnDeactivation)

      let inputNode = engine.inputNode
      let format = inputNode.outputFormat(forBus: 0)
      inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
        request.append(buffer)
        let level = Self.normalizedLevel(from: buffer)
        Task { @MainActor [weak self] in
          guard let self, self.isRecording else { return }
          var next = self.levels
          if !next.isEmpty { next.removeFirst() }
          next.append(level)
          self.levels = next
        }
      }

      engine.prepare()
      try engine.start()
      audioEngine = engine
      recognitionRequest = request
      isRecording = true

      recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
        Task { @MainActor [weak self] in
          guard let self else { return }
          if let result {
            let spoken = result.bestTranscription.formattedString
            let prefix = self.basePromptText.trimmingCharacters(in: .whitespacesAndNewlines)
            let merged = prefix.isEmpty ? spoken : "\(prefix) \(spoken)"
            self.onTranscriptUpdate?(merged)
          }
          if error != nil || (result?.isFinal == true) {
            self.stop()
          }
        }
      }
    } catch {
      stop()
      unavailableMessage = "Use the keyboard microphone to dictate here."
    }
  }

  func stop() {
    audioEngine?.inputNode.removeTap(onBus: 0)
    audioEngine?.stop()
    audioEngine = nil
    recognitionRequest?.endAudio()
    recognitionRequest = nil
    recognitionTask?.cancel()
    recognitionTask = nil
    isRecording = false
    levels = Array(repeating: 0, count: 32)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private static func normalizedLevel(from buffer: AVAudioPCMBuffer) -> Double {
    guard let channelData = buffer.floatChannelData?[0] else { return 0 }
    let frameCount = Int(buffer.frameLength)
    guard frameCount > 0 else { return 0 }
    var sum: Float = 0
    for i in 0..<frameCount {
      let sample = channelData[i]
      sum += sample * sample
    }
    let rms = sqrt(sum / Float(frameCount))
    let db = 20 * log10(max(rms, 1e-6))
    let clamped = max(-55, min(0, Double(db)))
    return sqrt((clamped + 55) / 55)
  }
}

// MARK: - View Model

@MainActor
private final class CueShareViewModel: ObservableObject {
  enum Phase: Equatable {
    case composing
    case sending
    case sent(destinationLabel: String)
    case failed(message: String)
  }

  @Published var promptText = ""
  @Published var link: CueLoadedLink?
  @Published var sharedText: String?
  @Published var attachments: [CueLoadedAttachment] = []
  @Published var targets: CueShareTargetsDocument?
  @Published var selectedDestination: CueShareDestination?
  @Published var phase: Phase = .composing
  @Published var isLoadingItems = true

  let appGroupId: String
  let hostAppScheme: String
  let preferredConversationId: String?
  let onDismiss: () -> Void
  let onOpenHostApp: (URL) -> Void

  private var credentialsByEnvId: [String: CueShareCredentialRecord] = [:]

  init(
    appGroupId: String,
    hostAppScheme: String,
    preferredConversationId: String?,
    onDismiss: @escaping () -> Void,
    onOpenHostApp: @escaping (URL) -> Void
  ) {
    self.appGroupId = appGroupId
    self.hostAppScheme = hostAppScheme
    self.preferredConversationId = preferredConversationId
    self.onDismiss = onDismiss
    self.onOpenHostApp = onOpenHostApp

    let loadedTargets = CueShareStorage.loadTargets(appGroupId: appGroupId)
    self.targets = loadedTargets
    if let creds = CueShareStorage.loadCredentials(appGroupId: appGroupId) {
      for record in creds.credentials {
        self.credentialsByEnvId[record.environmentId] = record
      }
    }
    self.selectedDestination = Self.initialDestination(
      targets: loadedTargets,
      preferredConversationId: preferredConversationId
    )
  }

  private static func initialDestination(
    targets: CueShareTargetsDocument?,
    preferredConversationId: String?
  ) -> CueShareDestination? {
    guard let targets else { return nil }
    if let convId = preferredConversationId, convId.hasPrefix("cue:thread:") {
      let parts = convId.split(separator: ":", maxSplits: 3).map(String.init)
      if parts.count == 4 {
        let envId = parts[2]
        let threadId = parts[3]
        if let matched = targets.threads.first(where: { $0.environmentId == envId && $0.threadId == threadId }) {
          return .existingThread(thread: matched)
        }
      }
    }
    if let defaultProject = targets.projects.first(where: { $0.environmentId == targets.defaultEnvironmentId })
      ?? targets.projects.first {
      return .newThread(project: defaultProject)
    }
    if let firstThread = targets.threads.first {
      return .existingThread(thread: firstThread)
    }
    return nil
  }

  var canSend: Bool {
    guard phase == .composing || isFailed else { return false }
    let hasContent = !promptText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      || link != nil
      || (sharedText != nil && !(sharedText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true))
      || !attachments.isEmpty
    return hasContent && !isLoadingItems
  }

  var isFailed: Bool {
    if case .failed = phase { return true }
    return false
  }

  var hasDirectCredentialForSelected: Bool {
    guard let dest = selectedDestination else { return false }
    return credentialsByEnvId[dest.environmentId] != nil
  }

  func composedMessageText() -> String {
    var parts: [String] = []
    if let link {
      if let title = link.title, !title.isEmpty {
        parts.append("\(title)\n\(link.url.absoluteString)")
      } else {
        parts.append(link.url.absoluteString)
      }
    }
    if let sharedText {
      let trimmed = sharedText.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty, trimmed != link?.url.absoluteString {
        parts.append(trimmed)
      }
    }
    let prompt = promptText.trimmingCharacters(in: .whitespacesAndNewlines)
    if !prompt.isEmpty {
      parts.append(prompt)
    }
    return parts.joined(separator: "\n\n")
  }

  func loadItems(_ items: [NSExtensionItem]) {
    Task {
      var loadedLink: CueLoadedLink?
      var loadedText: String?
      var loadedAttachments: [CueLoadedAttachment] = []

      for item in items {
        guard let providers = item.attachments else { continue }
        for provider in providers {
          if loadedLink == nil,
             provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
             !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
             let url = await Self.loadURL(provider) {
            loadedLink = CueLoadedLink(url: url, title: url.host, subtitle: url.host, thumbnail: nil)
          } else if loadedAttachments.count < 8,
                    provider.hasItemConformingToTypeIdentifier(UTType.image.identifier),
                    let imageAttachment = await Self.loadImageAttachment(provider) {
            loadedAttachments.append(imageAttachment)
          } else if loadedAttachments.count < 8,
                    provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
                      || provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier),
                    let fileAttachment = await Self.loadFileAttachment(provider) {
            loadedAttachments.append(fileAttachment)
          } else if loadedText == nil,
                    provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                    let text = await Self.loadText(provider) {
            loadedText = text
          }
        }
      }

      self.link = loadedLink
      self.sharedText = loadedText
      self.attachments = loadedAttachments
      self.isLoadingItems = false

      if let url = loadedLink?.url {
        self.fetchLinkMetadata(for: url)
      }
    }
  }

  private func fetchLinkMetadata(for url: URL) {
    let provider = LPMetadataProvider()
    provider.timeout = 4
    provider.startFetchingMetadata(for: url) { [weak self] metadata, _ in
      guard let metadata else { return }
      Task { @MainActor [weak self] in
        guard let self, var current = self.link, current.url == url else { return }
        if let title = metadata.title, !title.isEmpty {
          current.title = title
        }
        current.subtitle = url.host
        self.link = current
        if let imageProvider = metadata.imageProvider ?? metadata.iconProvider {
          imageProvider.loadObject(ofClass: UIImage.self) { [weak self] image, _ in
            guard let uiImage = image as? UIImage else { return }
            Task { @MainActor [weak self] in
              guard let self, var updated = self.link, updated.url == url else { return }
              updated.thumbnail = uiImage
              self.link = updated
            }
          }
        }
      }
    }
  }

  func sendDirect() {
    guard canSend else { return }
    guard let destination = selectedDestination,
          let credential = credentialsByEnvId[destination.environmentId] else {
      continueInCue()
      return
    }

    phase = .sending
    let startedAt = Date()
    let messageText = composedMessageText()
    let sendAttachments = attachments

    Task {
      do {
        try await CueShareClient.send(
          credential: credential,
          destination: destination,
          text: messageText,
          attachments: sendAttachments
        )
        // Minimum 180 ms spinner so the send-to-checkmark transition feels crisp.
        let elapsed = Date().timeIntervalSince(startedAt)
        if elapsed < 0.18 {
          try? await Task.sleep(nanoseconds: UInt64((0.18 - elapsed) * 1_000_000_000))
        }
        let generator = UINotificationFeedbackGenerator()
        generator.notificationOccurred(.success)
        self.phase = .sent(destinationLabel: destination.displayLabel)

        try? await Task.sleep(nanoseconds: 280_000_000)
        self.onDismiss()
      } catch {
        let generator = UINotificationFeedbackGenerator()
        generator.notificationOccurred(.error)
        self.phase = .failed(message: error.localizedDescription)
      }
    }
  }

  func continueInCue() {
    let staged = CueShareStorage.stageHandoff(
      appGroupId: appGroupId,
      promptText: promptText,
      sharedUrl: link?.url,
      sharedText: sharedText,
      destination: selectedDestination,
      attachments: attachments
    )
    if staged, let url = URL(string: "\(hostAppScheme)://share-handoff") {
      onOpenHostApp(url)
    } else {
      onDismiss()
    }
  }

  // MARK: - NSItemProvider Helpers (Memory-Safe for 120MB Extension Limit)

  private static func loadURL(_ provider: NSItemProvider) async -> URL? {
    await withCheckedContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
        if let url = item as? URL {
          continuation.resume(returning: url)
        } else if let str = item as? String, let url = URL(string: str) {
          continuation.resume(returning: url)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private static func loadText(_ provider: NSItemProvider) async -> String? {
    await withCheckedContinuation { continuation in
      provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
        continuation.resume(returning: item as? String)
      }
    }
  }

  private static func loadImageAttachment(_ provider: NSItemProvider) async -> CueLoadedAttachment? {
    await withCheckedContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
        guard let url, let downsampled = Self.downsampleImage(at: url, maxPixelSize: 1568) else {
          continuation.resume(returning: nil)
          return
        }
        let baseName = url.deletingPathExtension().lastPathComponent
        let name = baseName.isEmpty ? "image.jpg" : "\(baseName).jpg"
        continuation.resume(
          returning: CueLoadedAttachment(
            kind: .image(thumbnail: downsampled.thumbnail),
            name: name,
            mimeType: "image/jpeg",
            data: downsampled.jpegData
          )
        )
      }
    }
  }

  nonisolated private static func downsampleImage(
    at url: URL,
    maxPixelSize: Int
  ) -> (jpegData: Data, thumbnail: UIImage)? {
    let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, sourceOptions) else {
      return nil
    }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ]
    guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      return nil
    }
    let uiImage = UIImage(cgImage: cgImage)
    guard let jpegData = uiImage.jpegData(compressionQuality: 0.82) else {
      return nil
    }
    return (jpegData, uiImage)
  }

  private static func loadFileAttachment(_ provider: NSItemProvider) async -> CueLoadedAttachment? {
    let typeId = provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
      ? UTType.pdf.identifier
      : UTType.data.identifier
    return await withCheckedContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: typeId) { url, _ in
        guard let url,
              let values = try? url.resourceValues(forKeys: [.fileSizeKey]),
              let fileSize = values.fileSize,
              fileSize > 0,
              fileSize <= 15 * 1024 * 1024,
              let data = try? Data(contentsOf: url) else {
          continuation.resume(returning: nil)
          return
        }
        let utType = UTType(filenameExtension: url.pathExtension)
        let mimeType = utType?.preferredMIMEType ?? "application/octet-stream"
        continuation.resume(
          returning: CueLoadedAttachment(
            kind: .file,
            name: url.lastPathComponent,
            mimeType: mimeType,
            data: data
          )
        )
      }
    }
  }
}

// MARK: - Native SwiftUI DotScope Waveform

private struct CueDotScopeView: View {
  let levels: [Double]
  let isActive: Bool

  private let rows = 5

  var body: some View {
    GeometryReader { proxy in
      let columns = max(12, min(levels.count, Int(proxy.size.width / 6.5)))
      HStack(spacing: 0) {
        ForEach(0..<columns, id: \.self) { col in
          let sampleIndex = max(0, levels.count - columns + col)
          let level = isActive ? (levels.indices.contains(sampleIndex) ? levels[sampleIndex] : 0) : 0
          VStack(spacing: 2.5) {
            ForEach(0..<rows, id: \.self) { row in
              let intensity = cellIntensity(level: level, row: row, col: col, cols: columns)
              Circle()
                .fill(Color.white.opacity(intensity))
                .frame(width: 2.8, height: 2.8)
            }
          }
          if col < columns - 1 {
            Spacer(minLength: 1)
          }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(height: 24)
    .animation(.easeOut(duration: 0.09), value: levels)
  }

  private func cellIntensity(level: Double, row: Int, col: Int, cols: Int) -> Double {
    let center = Double(rows - 1) / 2.0
    let dist = abs(Double(row) - center)
    let normCol = cols > 1 ? Double(col) / Double(cols - 1) : 0.5
    let taper = sin(.pi * (0.08 + normCol * 0.84))
    let shaped = max(0, min(1, level)) * (0.35 + 0.65 * taper)
    let reach = shaped * (center + 0.45)
    let fill = max(0, min(1, reach - dist + 0.55))
    if dist == 0 {
      return isActive ? (0.20 + fill * 0.80) : 0.12
    }
    return fill > 0.05 ? (0.06 + fill * 0.90) : 0.03
  }
}

// MARK: - Floating Liquid Glass Share Sheet UI

private struct CueShareSheetView: View {
  @ObservedObject var model: CueShareViewModel
  @StateObject private var dictation = CueShareDictationController()
  @FocusState private var composerFocused: Bool
  @State private var dragOffset: CGFloat = 0

  private var isLocked: Bool {
    model.phase == .sending || isSent
  }

  private var isSent: Bool {
    if case .sent = model.phase { return true }
    return false
  }

  var body: some View {
    ZStack(alignment: .bottom) {
      Color.clear
        .contentShape(Rectangle())
        .ignoresSafeArea()
        .onTapGesture {
          if !isLocked {
            dictation.stop()
            model.onDismiss()
          }
        }

      VStack(spacing: 12) {
        Capsule()
          .fill(Color.white.opacity(0.28))
          .frame(width: 36, height: 4)
          .padding(.top, 8)

        // Top Bar: Cancel | Cue | Continue in Cue
        HStack {
          Button {
            dictation.stop()
            model.onDismiss()
          } label: {
            Image(systemName: "xmark")
              .font(.system(size: 14, weight: .semibold))
              .foregroundStyle(.white.opacity(0.9))
              .frame(width: 34, height: 34)
              .background(.ultraThinMaterial, in: Circle())
              .overlay(Circle().stroke(Color.white.opacity(0.14), lineWidth: 1))
          }
          .disabled(isLocked)

          Spacer()

          HStack(spacing: 8) {
            ZStack(alignment: .bottomLeading) {
              RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(
                  LinearGradient(
                    colors: [Color(white: 0.19), Color(white: 0.08)],
                    startPoint: .top,
                    endPoint: .bottom
                  )
                )
              RoundedRectangle(cornerRadius: 6, style: .continuous)
                .stroke(Color.white.opacity(0.22), lineWidth: 0.8)
              Text("cue")
                .font(.system(size: 7.5, weight: .bold, design: .rounded))
                .foregroundStyle(.white.opacity(0.95))
                .padding(.leading, 3.5)
                .padding(.bottom, 2.5)
            }
            .frame(width: 22, height: 22)
            Text("Cue")
              .font(.system(size: 16, weight: .semibold))
              .foregroundStyle(.white)
          }

          Spacer()

          Button {
            dictation.stop()
            model.continueInCue()
          } label: {
            Image(systemName: "arrow.up.forward.square")
              .font(.system(size: 14, weight: .semibold))
              .foregroundStyle(.white.opacity(0.9))
              .frame(width: 34, height: 34)
              .background(.ultraThinMaterial, in: Circle())
              .overlay(Circle().stroke(Color.white.opacity(0.14), lineWidth: 1))
          }
          .disabled(isLocked)
          .accessibilityLabel("Continue in Cue")
        }
        .padding(.horizontal, 14)

        // Preview Stage (dims & lifts slightly during send)
        VStack(spacing: 10) {
          if let link = model.link {
            linkPreviewCard(link)
          }

          if !model.attachments.isEmpty {
            attachmentsPreviewStrip
          }

          if let sharedText = model.sharedText,
             !sharedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
             sharedText != model.link?.url.absoluteString {
            Text(sharedText)
              .font(.system(size: 13))
              .foregroundStyle(.white.opacity(0.82))
              .lineLimit(3)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(11)
              .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                  .stroke(Color.white.opacity(0.1), lineWidth: 1)
              )
          }

          destinationChipsStrip
        }
        .padding(.horizontal, 14)
        .opacity(isLocked ? 0.45 : 1)
        .offset(y: isLocked ? -3 : 0)
        .animation(.easeOut(duration: 0.18), value: isLocked)

        // Status banner on Sent or Failure
        if case .sent(let label) = model.phase {
          HStack(spacing: 8) {
            Image(systemName: "checkmark.circle.fill")
              .foregroundStyle(Color(red: 0.43, green: 0.91, blue: 0.63))
            Text("Sent to \(label)")
              .font(.system(size: 13, weight: .semibold))
              .foregroundStyle(.white)
            Spacer()
          }
          .padding(.horizontal, 14)
          .padding(.vertical, 9)
          .background(Color(red: 0.0, green: 0.50, blue: 0.22).opacity(0.24), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
              .stroke(Color(red: 0.43, green: 0.91, blue: 0.63).opacity(0.4), lineWidth: 1)
          )
          .padding(.horizontal, 14)
        } else if case .failed(let message) = model.phase {
          HStack(spacing: 8) {
            Text(message)
              .font(.system(size: 12))
              .foregroundStyle(Color(red: 1.0, green: 0.60, blue: 0.60))
              .lineLimit(2)
            Spacer()
            Button("Open Cue") {
              model.continueInCue()
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(.white)
          }
          .padding(.horizontal, 14)
        } else if let dictationNotice = dictation.unavailableMessage {
          Text(dictationNotice)
            .font(.system(size: 11))
            .foregroundStyle(.white.opacity(0.65))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 18)
        }

        // Prompt Composer Box with DotScope Waveform & Morphing Send Button
        VStack(spacing: 8) {
          ZStack(alignment: .topLeading) {
            if model.promptText.isEmpty {
              Text("Tell Cue what to do with this…")
                .font(.system(size: 15))
                .foregroundStyle(.white.opacity(0.42))
                .padding(.top, 8)
                .padding(.leading, 5)
            }
            TextEditor(text: $model.promptText)
              .scrollContentBackground(.hidden)
              .font(.system(size: 15))
              .foregroundStyle(.white)
              .focused($composerFocused)
              .disabled(isLocked)
              .frame(minHeight: 74, maxHeight: 120)
          }

          HStack(spacing: 10) {
            Button {
              dictation.toggle(currentText: model.promptText) { updated in
                model.promptText = updated
              }
            } label: {
              Image(systemName: dictation.isRecording ? "stop.circle.fill" : "mic.fill")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(dictation.isRecording ? Color(red: 0.98, green: 0.70, blue: 0.51) : .white.opacity(0.7))
                .frame(width: 30, height: 30)
            }
            .disabled(isLocked)
            .accessibilityLabel(dictation.isRecording ? "Stop dictation" : "Dictate prompt")

            CueDotScopeView(levels: dictation.levels, isActive: dictation.isRecording)

            Button {
              dictation.stop()
              model.sendDirect()
            } label: {
              sendButtonGlyph
                .frame(width: 34, height: 34)
                .background(sendButtonBackground, in: Circle())
                .scaleEffect(isSent ? 1.12 : 1.0)
                .animation(.spring(response: 0.24, dampingFraction: 0.62), value: isSent)
            }
            .disabled(!model.canSend || isLocked)
            .accessibilityLabel(model.hasDirectCredentialForSelected ? "Send to Cue" : "Continue in Cue")
          }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(Color.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
          RoundedRectangle(cornerRadius: 20, style: .continuous)
            .stroke(Color.white.opacity(0.14), lineWidth: 1)
        )
        .padding(.horizontal, 14)
        .padding(.bottom, 14)
      }
      .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 30, style: .continuous))
      .background(Color(red: 0.11, green: 0.11, blue: 0.12).opacity(0.86), in: RoundedRectangle(cornerRadius: 30, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 30, style: .continuous)
          .stroke(Color.white.opacity(0.16), lineWidth: 1)
      )
      .padding(.horizontal, 10)
      .padding(.bottom, 8)
      .offset(y: max(0, dragOffset))
      .gesture(
        DragGesture()
          .onChanged { value in
            if !isLocked && value.translation.height > 0 {
              dragOffset = value.translation.height
            }
          }
          .onEnded { value in
            if !isLocked && (value.translation.height > 110 || value.predictedEndTranslation.height > 260) {
              dictation.stop()
              model.onDismiss()
            } else {
              withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                dragOffset = 0
              }
            }
          }
      )
    }
    .preferredColorScheme(.dark)
  }

  private var sendButtonBackground: Color {
    if isSent {
      return Color(red: 0.43, green: 0.91, blue: 0.63)
    }
    return model.canSend ? .white : Color.white.opacity(0.24)
  }

  @ViewBuilder
  private var sendButtonGlyph: some View {
    if case .sending = model.phase {
      ProgressView()
        .progressViewStyle(.circular)
        .tint(.black)
        .scaleEffect(0.75)
    } else if isSent {
      Image(systemName: "checkmark")
        .font(.system(size: 15, weight: .bold))
        .foregroundStyle(.black)
    } else {
      Image(systemName: "arrow.up")
        .font(.system(size: 15, weight: .bold))
        .foregroundStyle(model.canSend ? .black : .white.opacity(0.55))
    }
  }

  private func linkPreviewCard(_ link: CueLoadedLink) -> some View {
    HStack(spacing: 11) {
      if let thumb = link.thumbnail {
        Image(uiImage: thumb)
          .resizable()
          .scaledToFill()
          .frame(width: 48, height: 48)
          .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
      } else {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
          .fill(Color.white.opacity(0.10))
          .frame(width: 48, height: 48)
          .overlay(
            Image(systemName: "globe")
              .font(.system(size: 18, weight: .medium))
              .foregroundStyle(.white.opacity(0.7))
          )
      }

      VStack(alignment: .leading, spacing: 3) {
        Text(link.title ?? link.url.host ?? link.url.absoluteString)
          .font(.system(size: 13.5, weight: .semibold))
          .foregroundStyle(.white)
          .lineLimit(2)
        Text(link.subtitle ?? link.url.absoluteString)
          .font(.system(size: 11.5))
          .foregroundStyle(.white.opacity(0.58))
          .lineLimit(1)
      }

      Spacer(minLength: 4)

      Image(systemName: "link")
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(.white.opacity(0.55))
    }
    .padding(10)
    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .stroke(Color.white.opacity(0.11), lineWidth: 1)
    )
  }

  private var attachmentsPreviewStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(model.attachments) { attachment in
          ZStack(alignment: .topTrailing) {
            switch attachment.kind {
            case .image(let thumb):
              Image(uiImage: thumb)
                .resizable()
                .scaledToFill()
                .frame(width: 66, height: 66)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            case .file:
              VStack(spacing: 4) {
                Image(systemName: "doc.fill")
                  .font(.system(size: 18))
                  .foregroundStyle(.white.opacity(0.85))
                Text(attachment.name)
                  .font(.system(size: 10))
                  .foregroundStyle(.white.opacity(0.75))
                  .lineLimit(1)
              }
              .padding(8)
              .frame(width: 82, height: 66)
              .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            Button {
              model.attachments.removeAll { $0.id == attachment.id }
            } label: {
              Image(systemName: "xmark")
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 18, height: 18)
                .background(Color.black.opacity(0.7), in: Circle())
            }
            .padding(4)
            .disabled(isLocked)
          }
        }
      }
    }
  }

  private var destinationChipsStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        if let projects = model.targets?.projects, !projects.isEmpty {
          let activeProject: CueShareProjectTarget = {
            if case .newThread(let current) = model.selectedDestination {
              return current
            }
            return projects[0]
          }()
          let isNewSelected: Bool = {
            if case .newThread = model.selectedDestination { return true }
            return false
          }()

          if projects.count > 1 {
            Menu {
              ForEach(projects) { project in
                Button(project.title) {
                  model.selectedDestination = .newThread(project: project)
                }
              }
            } label: {
              destinationChipLabel(
                title: "+ New Thread",
                selected: isNewSelected
              )
            } primaryAction: {
              model.selectedDestination = .newThread(project: activeProject)
            }
          } else {
            Button {
              model.selectedDestination = .newThread(project: activeProject)
            } label: {
              destinationChipLabel(title: "+ New Thread", selected: isNewSelected)
            }
          }
        }

        ForEach(model.targets?.threads.prefix(8) ?? []) { thread in
          let selected = model.selectedDestination == .existingThread(thread: thread)
          Button {
            model.selectedDestination = .existingThread(thread: thread)
          } label: {
            destinationChipLabel(title: thread.title, selected: selected)
          }
        }
      }
    }
  }

  private func destinationChipLabel(title: String, selected: Bool) -> some View {
    Text(title)
      .font(.system(size: 13, weight: selected ? .semibold : .medium))
      .foregroundStyle(selected ? .black : .white.opacity(0.88))
      .lineLimit(1)
      .padding(.horizontal, 13)
      .padding(.vertical, 8)
      .background(
        selected ? Color.white : Color.white.opacity(0.11),
        in: Capsule()
      )
      .overlay(
        Capsule().stroke(Color.white.opacity(selected ? 0 : 0.12), lineWidth: 1)
      )
  }
}

// MARK: - Extension Principal ViewController

@objc(ShareIntoViewController)
final class ShareIntoViewController: UIViewController {
  private var viewModel: CueShareViewModel?

  private var hostAppScheme: String {
    (Bundle.main.object(forInfoDictionaryKey: "MainTargetUrlScheme") as? String) ?? "cue"
  }

  private var appGroupId: String {
    (Bundle.main.object(forInfoDictionaryKey: "AppGroupId") as? String) ?? ""
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    preferredContentSize = CGSize(width: 0, height: 432)
    if let sheet = sheetPresentationController {
      sheet.detents = [
        .custom(identifier: .init("cueShareCompact")) { _ in 432 },
        .medium(),
      ]
      sheet.prefersGrabberVisible = false
      sheet.preferredCornerRadius = 32
    }

    let intent = extensionContext?.intent as? INSendMessageIntent
    let preferredConversationId = intent?.conversationIdentifier

    let model = CueShareViewModel(
      appGroupId: appGroupId,
      hostAppScheme: hostAppScheme,
      preferredConversationId: preferredConversationId,
      onDismiss: { [weak self] in
        self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
      },
      onOpenHostApp: { [weak self] url in
        self?.openParentApp(url: url)
      }
    )
    self.viewModel = model

    let host = UIHostingController(rootView: CueShareSheetView(model: model))
    host.view.backgroundColor = .clear
    host.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(host)
    view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    host.didMove(toParent: self)

    if let items = extensionContext?.inputItems as? [NSExtensionItem] {
      model.loadItems(items)
    } else {
      model.isLoadingItems = false
    }
  }

  private func openParentApp(url: URL) {
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication {
        application.open(url, options: [:]) { [weak self] _ in
          self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
        return
      }
      responder = current.next
    }
    extensionContext?.open(url) { [weak self] _ in
      self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
  }
}
