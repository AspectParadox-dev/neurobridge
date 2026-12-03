/**
 * BluetoothAudioNativeModule — records the user's question for Whisper.
 *
 * The glasses act as a Bluetooth hands-free headset, so iOS exposes their microphone as a
 * Bluetooth HFP input. This is the same route Meta's CameraAccess sample uses, and it needs
 * no experimental SDK approval. If no Bluetooth input is present, the phone's microphone is
 * used instead and the diagnostics log says so.
 *
 * JS side: src/services/BluetoothAudioManager.js
 *   startRecording() → absolute path of the .m4a being written
 *   stopRecording()  → same path, once the file is finalised
 */

import AVFoundation
import Foundation
import React

@objc(BluetoothAudioNativeModule)
final class BluetoothAudioNativeModule: NSObject {
  private var recorder: AVAudioRecorder?
  private var currentURL: URL?
  private var startedAt: Date?

  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc(startRecording:rejecter:)
  func startRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let glasses = GlassesSession.shared
      guard await AVAudioApplication.requestRecordPermission() else {
        glasses.log("Microphone permission denied", level: "error")
        reject("MIC_DENIED", "Microphone access is off. Turn it on in Settings > NeuroBridge.", nil)
        return
      }

      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
          .playAndRecord,
          mode: .default,
          options: [.allowBluetoothHFP, .allowBluetoothA2DP, .defaultToSpeaker]
        )
        try session.setActive(true)

        var source = "phone microphone (no Bluetooth microphone found)"
        if let glassesInput = session.availableInputs?.first(where: { $0.portType == .bluetoothHFP }) {
          try session.setPreferredInput(glassesInput)
          source = "Bluetooth microphone: \(glassesInput.portName)"
        }

        let url = FileManager.default.temporaryDirectory
          .appendingPathComponent("neurobridge_question_\(Int(Date().timeIntervalSince1970 * 1000)).m4a")
        let settings: [String: Any] = [
          AVFormatIDKey: kAudioFormatMPEG4AAC,
          AVSampleRateKey: 16_000,
          AVNumberOfChannelsKey: 1,
          AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
        ]
        let newRecorder = try AVAudioRecorder(url: url, settings: settings)
        guard newRecorder.record() else {
          throw GlassesError("The microphone refused to start recording.")
        }

        recorder = newRecorder
        currentURL = url
        startedAt = Date()
        glasses.log("Recording question from \(source)")
        resolve(url.path)
      } catch {
        glasses.log("Recording failed to start: \(error.localizedDescription)", level: "error")
        reject("RECORDING_FAILED", error.localizedDescription, error)
      }
    }
  }

  @objc(stopRecording:rejecter:)
  func stopRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      guard let recorder, let url = currentURL else {
        resolve(nil)
        return
      }
      recorder.stop()
      self.recorder = nil
      self.currentURL = nil

      let seconds = startedAt.map { Date().timeIntervalSince($0) } ?? 0
      let bytes = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
      let tenths = (seconds * 10).rounded() / 10
      GlassesSession.shared.log("Recorded \(tenths) s of audio (\(bytes / 1024) KB)")
      resolve(url.path)
    }
  }
}
