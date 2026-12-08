/**
 * GlassesSession — the app's single connection to the Meta glasses.
 *
 * Wraps Meta's Wearables Device Access Toolkit (MWDATCore + MWDATCamera):
 *   1. configure()       — called once at launch from AppDelegate
 *   2. ensureRegistered() — one-time approval of NeuroBridge inside the Meta AI app
 *   3. connect()         — device session + camera permission + camera stream
 *   4. captureFrame()    — the next camera frame as a base64 JPEG
 *   5. disconnect()
 *
 * Every step is written to the diagnostics log, which the JS app shows on screen.
 * Without a Mac there is no Xcode console, so this log is how hardware problems
 * get diagnosed.
 */

import Foundation
import UIKit
import MWDATCore
import MWDATCamera

struct GlassesError: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

/// Lets the camera thread ask "does anyone want this frame?" without hopping to the main actor
/// for every one of the ~15 frames per second.
final class FrameRequestFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var wanted = false

  func request() { lock.lock(); wanted = true; lock.unlock() }
  func cancel() { lock.lock(); wanted = false; lock.unlock() }

  /// Returns true once per request.
  func take() -> Bool {
    lock.lock(); defer { lock.unlock() }
    guard wanted else { return false }
    wanted = false
    return true
  }
}

@MainActor
final class GlassesSession {
  static let shared = GlassesSession()

  /// Set by DATSDKNativeModule so events reach JavaScript.
  var eventSink: ((String, [String: Any]) -> Void)?

  private(set) var logs: [[String: Any]] = []
  private let maxLogs = 300

  private var configured = false
  private var registrationState: RegistrationState?
  /// Set when the Meta AI app returns with an error, so the approval wait can end early.
  private var registrationFailure: String?
  private var deviceIds: [DeviceIdentifier] = []
  /// Kept for the app's lifetime: a new selector needs time to find the glasses.
  private var deviceSelector: AutoDeviceSelector?
  private var activeDeviceId: DeviceIdentifier?
  private var connectionState = "DISCONNECTED"
  private var monitorTasks: [Task<Void, Never>] = []

  private var deviceSession: DeviceSession?
  /// Bumped for every new session so a late "stopped" from an old one is ignored.
  private var sessionGeneration = 0
  private var camera: MWDATCamera.Camera?
  /// Bumped for every new camera so late events from an old stream are ignored.
  private var cameraGeneration = 0
  private var sessionState: DeviceSessionState = .idle
  private var streamState: StreamState = .stopped
  /// A new stream reports "stopped" before it starts; only a stop after activity is a real one.
  private var streamSawActivity = false
  /// True once connect() has finished, until the session ends.
  private var cameraLive = false
  private var lastGlassesError: String?
  // Replaced on teardown: clear() may finish later and must not cancel the next session's listeners.
  private var sessionTokens = ListenerTokenBag()
  private var streamTokens = ListenerTokenBag()

  private let frameFlag = FrameRequestFlag()
  private let firstFrameFlag = FrameRequestFlag()
  private var pendingFrame: (id: Int, continuation: CheckedContinuation<UIImage?, Never>)?
  private var pendingPhoto: (id: Int, continuation: CheckedContinuation<Data?, Never>)?
  private var requestCounter = 0
  private var frameIndex = 0

  private init() {}

  // MARK: - Launch

  func configure() {
    guard !configured else { return }
    do {
      try Wearables.configure()
      configured = true
      log("Meta glasses SDK configured")
    } catch {
      log("Meta glasses SDK failed to configure: \(error.localizedDescription)", level: "error")
      return
    }

    let wearables = Wearables.shared
    registrationState = wearables.registrationState
    deviceIds = wearables.devices
    let selector = AutoDeviceSelector(wearables: wearables)
    deviceSelector = selector
    activeDeviceId = selector.activeDevice
    log("Registration with Meta AI: \(wearables.registrationState.description)")

    monitorTasks.append(Task { [weak self] in
      for await state in wearables.registrationStateStream() {
        self?.handleRegistration(state)
      }
    })
    monitorTasks.append(Task { [weak self] in
      for await ids in wearables.devicesStream() {
        self?.handleDevices(ids)
      }
    })
    monitorTasks.append(Task { [weak self] in
      for await id in selector.activeDeviceStream() {
        self?.handleActiveDevice(id)
      }
    })
    updateConnectionState()
  }

  /// Forwards the Meta AI app's callback URL to the SDK. Returns false for unrelated links.
  func handle(url: URL) -> Bool {
    guard
      let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
      components.queryItems?.contains(where: { $0.name == "metaWearablesAction" }) == true
    else {
      return false
    }
    log("Returned from the Meta AI app")
    Task {
      do {
        _ = try await Wearables.shared.handleUrl(url)
      } catch {
        self.registrationFailure = error.localizedDescription
        self.log("Meta AI callback failed: \(error.localizedDescription)", level: "error")
      }
    }
    return true
  }

  // MARK: - Registration

  private var isRegistered: Bool {
    guard configured else { return false }
    return Wearables.shared.registrationState == .registered
  }

  /// Opens the Meta AI app for approval if NeuroBridge isn't registered yet, then waits
  /// (up to 2 minutes) for the user to approve and return.
  func ensureRegistered() async throws {
    guard configured else {
      throw GlassesError("The Meta glasses SDK didn't start. Check the diagnostics log.")
    }
    if isRegistered { return }

    log("Opening the Meta AI app so you can approve NeuroBridge…")
    registrationFailure = nil
    do {
      try await Wearables.shared.startRegistration()
    } catch {
      log("Registration request returned: \(error.localizedDescription)", level: "warn")
      // Any other error means the Meta AI app never opened, so there is no approval to wait for.
      guard let registrationError = error as? RegistrationError, registrationError == .alreadyRegistered else {
        throw GlassesError("Couldn't register with the Meta AI app: \(error.localizedDescription)")
      }
    }

    try await waitUntil(timeout: 120, what: "approval in the Meta AI app") {
      if self.isRegistered { return true }
      if let failure = self.registrationFailure {
        throw GlassesError("The Meta AI app didn't approve NeuroBridge: \(failure)")
      }
      return false
    }
    log("NeuroBridge is approved in the Meta AI app")
  }

  // MARK: - Connect / disconnect

  /// Starts a device session and the camera stream. Safe to call when already streaming.
  func connect() async throws {
    try await ensureRegistered()
    if cameraLive, streamState == .streaming { return }
    if deviceSession != nil { disconnect() }

    let wearables = Wearables.shared
    guard let selector = deviceSelector else {
      throw GlassesError("The Meta glasses SDK didn't start. Check the diagnostics log.")
    }
    if selector.activeDevice == nil {
      log("Waiting for glasses — power them on and unfold them…")
      try await waitUntil(timeout: 20, what: "your glasses. Check they're on, unfolded and connected in the Meta AI app") {
        selector.activeDevice != nil
      }
    }

    // 1. Device session
    let session: DeviceSession
    do {
      session = try wearables.createSession(deviceSelector: selector)
    } catch {
      throw GlassesError("Couldn't create a session with the glasses: \(error.localizedDescription)")
    }
    deviceSession = session
    sessionGeneration += 1
    let generation = sessionGeneration
    // The previous session may have left this at .stopped, which would fail the wait below.
    sessionState = .idle
    lastGlassesError = nil
    session.statePublisher.listen { [weak self] state in
      Task { @MainActor in self?.handleSessionState(state, generation: generation) }
    }.store(in: sessionTokens)
    session.errorPublisher.listen { [weak self] error in
      let message = error.localizedDescription
      Task { @MainActor in self?.noteError("Glasses session error", message) }
    }.store(in: sessionTokens)

    log("Starting glasses session…")
    do {
      try session.start()
    } catch {
      disconnect()
      throw GlassesError("Glasses session failed to start: \(error.localizedDescription)")
    }
    try await waitForSessionStarted()

    // 2. Camera permission (granted inside the Meta AI app)
    do {
      if try await wearables.checkPermissionStatus(.camera) != .granted {
        log("Opening the Meta AI app to allow camera access…")
        guard try await wearables.requestPermission(.camera) == .granted else {
          disconnect()
          throw GlassesError("Camera access wasn't allowed in the Meta AI app.")
        }
      }
      log("Camera permission granted")
    } catch let error as GlassesError {
      throw error
    } catch {
      disconnect()
      throw GlassesError("Camera permission check failed: \(error.localizedDescription)")
    }

    // The session can pause or stop while the Meta AI app is in front.
    try await waitForSessionStarted()

    // 3. Camera stream (runs over a direct Wi-Fi link to the glasses)
    let config = StreamConfiguration(videoCodec: .raw, resolution: .medium, frameRate: 15)
    let newCamera: MWDATCamera.Camera
    do {
      guard let added = try session.addCamera(config: config) else {
        disconnect()
        throw GlassesError("The glasses didn't provide a camera.")
      }
      newCamera = added
    } catch let error as GlassesError {
      throw error
    } catch {
      disconnect()
      throw GlassesError("Couldn't add the camera: \(error.localizedDescription)")
    }
    camera = newCamera
    cameraGeneration += 1
    streamSawActivity = false
    attachStreamListeners(newCamera.stream, generation: cameraGeneration)

    log("Starting camera stream…")
    streamState = .starting
    firstFrameFlag.request()
    newCamera.stream.start()
    do {
      try await waitUntil(timeout: 25, what: "the camera stream to start") {
        if self.streamState == .stopped { throw GlassesError("The camera stream stopped while starting.") }
        return self.streamState == .streaming
      }
    } catch {
      disconnect()
      throw withReason(error)
    }
    cameraLive = true
    log("Glasses camera is live")
  }

  private func waitForSessionStarted() async throws {
    do {
      try await waitUntil(timeout: 20, what: "the glasses session to start") {
        if self.sessionState == .stopped || self.deviceSession == nil {
          throw GlassesError("The glasses session stopped while starting.")
        }
        return self.sessionState == .started
      }
    } catch {
      disconnect()
      throw withReason(error)
    }
  }

  func disconnect() {
    guard deviceSession != nil || camera != nil else { return }
    let oldCamera = camera
    let oldSession = deviceSession
    releaseSession()
    oldCamera?.stop()
    oldSession?.stop()
    log("Disconnected from glasses")
  }

  private func releaseSession() {
    failPending()
    streamTokens.clear()
    streamTokens = ListenerTokenBag()
    sessionTokens.clear()
    sessionTokens = ListenerTokenBag()
    camera = nil
    cameraLive = false
    streamState = .stopped
    deviceSession = nil
    sessionState = .idle
  }

  private func noteError(_ prefix: String, _ message: String) {
    lastGlassesError = message
    log("\(prefix): \(message)", level: "error")
  }

  /// Adds the SDK's own explanation (battery low, glasses folded, ...) to a generic failure.
  private func withReason(_ error: Error) -> GlassesError {
    let message = error.localizedDescription
    guard let reason = lastGlassesError else { return GlassesError(message) }
    return GlassesError("\(message) \(reason)")
  }

  // MARK: - Capture

  /// The next camera frame as a JPEG. Falls back to a still photo if no frame arrives in 2 s.
  func captureFrame() async throws -> [String: Any] {
    guard camera != nil else {
      throw GlassesError("The glasses camera isn't running. Tap Connect Glasses.")
    }
    if streamState == .paused {
      throw GlassesError("The glasses camera is paused. Tap the side of the glasses to resume.")
    }
    guard streamState == .streaming else {
      throw GlassesError("The glasses camera isn't streaming yet (state: \(describe(streamState))).")
    }

    let started = Date()
    var image = await nextFrame(timeout: 2.0)
    if image == nil {
      log("No video frame within 2 s — trying a still photo", level: "warn")
      if let data = await stillPhoto(timeout: 10.0) { image = UIImage(data: data) }
    }
    guard let original = image else {
      throw GlassesError("Couldn't get a picture from the glasses camera.")
    }
    let photo = Self.sizedForUpload(original)
    guard let jpeg = photo.jpegData(compressionQuality: 0.7) else {
      throw GlassesError("Couldn't convert the glasses picture to a JPEG.")
    }

    frameIndex += 1
    let ms = Int(Date().timeIntervalSince(started) * 1000)
    log("Captured photo \(Int(photo.size.width))×\(Int(photo.size.height)), \(jpeg.count / 1024) KB in \(ms) ms")
    return [
      "base64": jpeg.base64EncodedString(),
      "timestamp": Date().timeIntervalSince1970 * 1000,
      "frameIndex": frameIndex,
      "isMock": false,
      "width": Int(photo.size.width),
      "height": Int(photo.size.height),
    ]
  }

  /// Still photos can be 12 MP, which is slow to upload and can exceed Claude's image size limit.
  private static func sizedForUpload(_ image: UIImage) -> UIImage {
    let maxSide: CGFloat = 1568
    let width = image.size.width * image.scale
    let height = image.size.height * image.scale
    guard max(width, height) > maxSide else { return image }
    let factor = maxSide / max(width, height)
    let size = CGSize(width: (width * factor).rounded(), height: (height * factor).rounded())
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
  }

  private func nextFrame(timeout: TimeInterval) async -> UIImage? {
    requestCounter += 1
    let id = requestCounter
    return await withCheckedContinuation { continuation in
      pendingFrame?.continuation.resume(returning: nil)
      pendingFrame = (id, continuation)
      frameFlag.request()
      Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
        if let pending = self.pendingFrame, pending.id == id {
          self.pendingFrame = nil
          self.frameFlag.cancel()
          pending.continuation.resume(returning: nil)
        }
      }
    }
  }

  private func stillPhoto(timeout: TimeInterval) async -> Data? {
    guard let stream = camera?.stream else { return nil }
    requestCounter += 1
    let id = requestCounter
    return await withCheckedContinuation { continuation in
      pendingPhoto?.continuation.resume(returning: nil)
      pendingPhoto = (id, continuation)
      guard stream.capturePhoto(format: .jpeg) else {
        pendingPhoto = nil
        log("The glasses refused to take a still photo", level: "error")
        continuation.resume(returning: nil)
        return
      }
      Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
        if let pending = self.pendingPhoto, pending.id == id {
          self.pendingPhoto = nil
          pending.continuation.resume(returning: nil)
        }
      }
    }
  }

  private func deliverFrame(_ image: UIImage?) {
    guard let pending = pendingFrame else { return }
    pendingFrame = nil
    pending.continuation.resume(returning: image)
  }

  private func deliverPhoto(_ data: Data) {
    guard let pending = pendingPhoto else { return }
    pendingPhoto = nil
    pending.continuation.resume(returning: data)
  }

  private func failPending() {
    frameFlag.cancel()
    pendingFrame?.continuation.resume(returning: nil)
    pendingFrame = nil
    pendingPhoto?.continuation.resume(returning: nil)
    pendingPhoto = nil
  }

  // MARK: - Listeners

  private func attachStreamListeners(_ stream: MWDATCamera.Stream, generation: Int) {
    let flag = frameFlag
    stream.statePublisher.listen { [weak self] state in
      Task { @MainActor in self?.handleStreamState(state, generation: generation) }
    }.store(in: streamTokens)

    stream.errorPublisher.listen { [weak self] error in
      let message = error.localizedDescription
      Task { @MainActor in self?.noteError("Camera error", message) }
    }.store(in: streamTokens)

    // Runs off the main thread for every frame; only converts a frame when one was requested.
    let firstFrame = firstFrameFlag
    stream.videoFramePublisher.listen { [weak self] frame in
      if firstFrame.take() {
        Task { @MainActor in self?.log("First video frame received from the glasses") }
      }
      guard flag.take() else { return }
      let image = frame.makeUIImage()
      Task { @MainActor in self?.deliverFrame(image) }
    }.store(in: streamTokens)

    stream.photoDataPublisher.listen { [weak self] photo in
      let data = photo.data
      Task { @MainActor in self?.deliverPhoto(data) }
    }.store(in: streamTokens)
  }

  private func handleSessionState(_ state: DeviceSessionState, generation: Int) {
    guard deviceSession != nil, generation == sessionGeneration else { return }
    sessionState = state
    log("Glasses session: \(state.description)")
    if state == .stopped {
      releaseSession()
      emit("onConnectionStateChange", ["state": "SESSION_STOPPED", "timestamp": nowMs()])
    }
  }

  private func handleStreamState(_ state: StreamState, generation: Int) {
    guard camera != nil, generation == cameraGeneration else { return }
    if state == .stopped && !streamSawActivity { return }
    streamSawActivity = true
    streamState = state
    log("Camera stream: \(describe(state))")
    guard state == .stopped else { return }
    failPending()
    // While connecting, connect() reports the failure itself.
    if cameraLive {
      disconnect()
      emit("onConnectionStateChange", ["state": "SESSION_STOPPED", "timestamp": nowMs()])
    }
  }

  private func handleRegistration(_ state: RegistrationState) {
    registrationState = state
    log("Registration with Meta AI: \(state.description)")
    updateConnectionState()
  }

  private func handleDevices(_ ids: [DeviceIdentifier]) {
    deviceIds = ids
    if ids.isEmpty {
      log("No glasses available")
    } else {
      let names = ids.map { Wearables.shared.deviceForIdentifier($0)?.nameOrId() ?? $0 }
      log("Glasses known to Meta AI: \(names.joined(separator: ", "))")
    }
  }

  private func handleActiveDevice(_ id: DeviceIdentifier?) {
    activeDeviceId = id
    log(id == nil ? "Glasses are off, folded or out of range" : "Glasses are on and reachable")
    updateConnectionState()
  }

  /// CONNECTED means "approved and glasses reachable", which is when the app may auto-connect.
  private func updateConnectionState() {
    let next = (isRegistered && activeDeviceId != nil) ? "CONNECTED" : "DISCONNECTED"
    guard next != connectionState else { return }
    connectionState = next
    // A running session reports its own end (SESSION_STOPPED); a brief dropout must not kill it.
    if next == "DISCONNECTED" && deviceSession != nil { return }
    emit("onConnectionStateChange", ["state": next, "timestamp": nowMs()])
  }

  // MARK: - Status + logging

  func status() -> [String: Any] {
    [
      "configured": configured,
      "registered": isRegistered,
      "registrationState": registrationState?.description ?? "unknown",
      "devices": deviceIds.count,
      "sessionState": sessionState.description,
      "streamState": describe(streamState),
      "connectionState": connectionState,
    ]
  }

  func log(_ message: String, level: String = "info") {
    let entry: [String: Any] = [
      "time": nowMs(),
      "level": level,
      "source": "glasses",
      "message": message,
    ]
    logs.append(entry)
    if logs.count > maxLogs { logs.removeFirst(logs.count - maxLogs) }
    NSLog("[NeuroBridge] %@", message)
    emit("onLog", entry)
  }

  private func emit(_ name: String, _ body: [String: Any]) {
    eventSink?(name, body)
  }

  private func describe(_ state: StreamState) -> String {
    switch state {
    case .streaming: return "streaming"
    case .starting: return "starting"
    case .waitingForDevice: return "waiting for device"
    case .stopping: return "stopping"
    case .stopped: return "stopped"
    case .paused: return "paused"
    @unknown default: return "unknown"
    }
  }

  private func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

  private func waitUntil(
    timeout: TimeInterval,
    what: String,
    _ condition: @MainActor () throws -> Bool
  ) async throws {
    // Counts polls, not clock time: iOS suspends the app while the Meta AI app is in front,
    // and that time must not use up the timeout.
    var waited: TimeInterval = 0
    while !(try condition()) {
      if waited >= timeout {
        throw GlassesError("Timed out waiting for \(what).")
      }
      try await Task.sleep(nanoseconds: 250_000_000)
      waited += 0.25
    }
  }
}
