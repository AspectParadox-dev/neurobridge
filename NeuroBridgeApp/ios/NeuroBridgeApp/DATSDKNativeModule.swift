/**
 * DATSDKNativeModule — the React Native bridge to GlassesSession.
 *
 * JS side: src/sdk/DATSDKManager.js (real-device mode).
 *   initialize()       → configure SDK + one-time Meta AI approval
 *   startVideoStream() → device session + camera stream
 *   captureFrame()     → { base64, timestamp, frameIndex, isMock: false, width, height }
 *   stopVideoStream()  → disconnect
 *   getStatus(), getLogs()
 * Events: onConnectionStateChange { state }, onLog { time, level, source, message }
 */

import Foundation
import React

@objc(DATSDKNativeModule)
final class DATSDKNativeModule: RCTEventEmitter {
  private var hasListeners = false

  override init() {
    super.init()
    Task { @MainActor [weak self] in
      GlassesSession.shared.eventSink = { name, body in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: name, body: body)
      }
    }
  }

  // `override`: RCTEventEmitter already declares this. The other two modules subclass
  // NSObject instead, so theirs are plain declarations.
  @objc override static func requiresMainQueueSetup() -> Bool { true }

  override func supportedEvents() -> [String]! {
    ["onConnectionStateChange", "onLog"]
  }

  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  @objc(initializeSDK:rejecter:)
  func initializeSDK(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let glasses = GlassesSession.shared
      glasses.configure()
      do {
        try await glasses.ensureRegistered()
        resolve(glasses.status())
      } catch {
        reject("GLASSES_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc(startVideoStream:rejecter:)
  func startVideoStream(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      do {
        try await GlassesSession.shared.connect()
        resolve(GlassesSession.shared.status())
      } catch {
        reject("GLASSES_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc(captureFrame:rejecter:)
  func captureFrame(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      do {
        resolve(try await GlassesSession.shared.captureFrame())
      } catch {
        reject("GLASSES_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc(stopVideoStream:rejecter:)
  func stopVideoStream(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      GlassesSession.shared.disconnect()
      resolve(nil)
    }
  }

  @objc(getStatus:rejecter:)
  func getStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in resolve(GlassesSession.shared.status()) }
  }

  @objc(getLogs:rejecter:)
  func getLogs(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in resolve(GlassesSession.shared.logs) }
  }
}
