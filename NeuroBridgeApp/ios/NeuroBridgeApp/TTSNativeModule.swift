/**
 * TTSNativeModule — speaks advice with the iPhone's built-in voice.
 *
 * Audio goes to whatever is connected, which is the glasses' speakers when they're paired.
 * The promise resolves when the sentence has finished being spoken, so the pipeline's
 * latency measurement includes speech.
 *
 * JS side: src/services/TTSService.js (USE_REAL_TTS=true)
 *   speak({ text, rate, urgency }) → { spokenText, urgency, rate, durationMs }
 *   rate is the app's urgency rate (1.0 / 1.15 / 1.3), applied as a multiplier on iOS's default.
 */

import AVFoundation
import Foundation
import React

@objc(TTSNativeModule)
final class TTSNativeModule: NSObject, AVSpeechSynthesizerDelegate {
  private struct Pending {
    let resolve: RCTPromiseResolveBlock
    let started: Date
    let text: String
    let rate: Double
    let urgency: String
  }

  private let synthesizer = AVSpeechSynthesizer()
  private var pending: [ObjectIdentifier: Pending] = [:]

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc(speak:resolver:rejecter:)
  func speak(
    _ options: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let text = ((options["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let rate = (options["rate"] as? NSNumber)?.doubleValue ?? 1.0
      let urgency = (options["urgency"] as? String) ?? "low"

      guard !text.isEmpty else {
        resolve(["spokenText": "", "urgency": urgency, "rate": rate, "durationMs": 0])
        return
      }

      let session = AVAudioSession.sharedInstance()
      do {
        try session.setCategory(.playback, mode: .spokenAudio, options: [])
        try session.setActive(true)
      } catch {
        MainActor.assumeIsolated {
          GlassesSession.shared.log("Couldn't prepare audio output: \(error.localizedDescription)", level: "warn")
        }
      }

      let utterance = AVSpeechUtterance(string: text)
      utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
      utterance.rate = min(
        AVSpeechUtteranceMaximumSpeechRate,
        Float(Double(AVSpeechUtteranceDefaultSpeechRate) * rate)
      )

      let route = session.currentRoute.outputs.map { $0.portName }.joined(separator: ", ")
      MainActor.assumeIsolated {
        GlassesSession.shared.log("Speaking through \(route.isEmpty ? "unknown output" : route)")
      }

      self.pending[ObjectIdentifier(utterance)] = Pending(
        resolve: resolve, started: Date(), text: text, rate: rate, urgency: urgency
      )
      self.synthesizer.speak(utterance)
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    finish(utterance)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    finish(utterance)
  }

  private func finish(_ utterance: AVSpeechUtterance) {
    DispatchQueue.main.async {
      guard let item = self.pending.removeValue(forKey: ObjectIdentifier(utterance)) else { return }
      item.resolve([
        "spokenText": item.text,
        "urgency": item.urgency,
        "rate": item.rate,
        "durationMs": Int(Date().timeIntervalSince(item.started) * 1000),
      ])
    }
  }
}
