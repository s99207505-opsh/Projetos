import Foundation
import Darwin
import ScreenCaptureKit
import CoreMedia
import CoreVideo
import ImageIO
import UniformTypeIdentifiers

// Length-prefixed JPEG frames on stdout: UInt32 big-endian size, then JPEG bytes.
// Target: 120 fps of the full 1280x800 display, cursor included.

setbuf(stdout, nil)
let stdoutFlags = fcntl(STDOUT_FILENO, F_GETFL)
_ = fcntl(STDOUT_FILENO, F_SETFL, stdoutFlags | O_NONBLOCK)

func writeAll(_ data: Data) -> Bool {
    return data.withUnsafeBytes { raw in
        guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return false }
        var sent = 0
        while sent < data.count {
            let n = Darwin.write(STDOUT_FILENO, base + sent, data.count - sent)
            if n > 0 {
                sent += n
                continue
            }
            if n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) {
                usleep(200)
                continue
            }
            return false
        }
        return true
    }
}

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    private let queue = DispatchQueue(label: "cloud-tower-capture", qos: .userInteractive)
    private var busy = false
    private let lock = NSLock()
    private var latest: CVPixelBuffer?
    private var frames = 0
    private var windowStart = CFAbsoluteTimeGetCurrent()
    private var timer: DispatchSourceTimer?

    func startClock() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: 1.0 / 120.0, leeway: .milliseconds(0))
        timer.setEventHandler { [weak self] in self?.emit() }
        timer.resume()
        self.timer = timer
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        fputs("capture stopped: \(error)\n", stderr)
        exit(1)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid, let pb = sampleBuffer.imageBuffer else { return }
        lock.lock()
        latest = pb
        lock.unlock()
    }

    private func emit() {
        lock.lock()
        if busy {
            lock.unlock()
            return
        }
        guard let pb = latest else {
            lock.unlock()
            return
        }
        busy = true
        lock.unlock()

        guard let jpeg = Self.jpeg(pb) else {
            lock.lock(); busy = false; lock.unlock()
            return
        }
        var length = UInt32(jpeg.count).bigEndian
        var packet = Data(bytes: &length, count: 4)
        packet.append(jpeg)
        if !writeAll(packet) {
            lock.lock(); busy = false; lock.unlock()
            return
        }

        lock.lock()
        busy = false
        frames += 1
        let stamp = CFAbsoluteTimeGetCurrent()
        if stamp - windowStart >= 2 {
            let fps = Double(frames) / (stamp - windowStart)
            fputs(String(format: "capture fps %.1f\n", fps), stderr)
            frames = 0
            windowStart = stamp
        }
        lock.unlock()
    }

    static func jpeg(_ pb: CVPixelBuffer) -> Data? {
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        let width = CVPixelBufferGetWidth(pb)
        let height = CVPixelBufferGetHeight(pb)
        guard let base = CVPixelBufferGetBaseAddress(pb) else { return nil }
        let stride = CVPixelBufferGetBytesPerRow(pb)
        let space = CGColorSpaceCreateDeviceRGB()
        let info = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let ctx = CGContext(
            data: base,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: stride,
            space: space,
            bitmapInfo: info
        ), let image = ctx.makeImage() else { return nil }
        let outW = 960
        let outH = 600
        guard let scaled = CGContext(
            data: nil,
            width: outW,
            height: outH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: space,
            bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { return nil }
        scaled.interpolationQuality = .low
        scaled.draw(image, in: CGRect(x: 0, y: 0, width: outW, height: outH))
        guard let small = scaled.makeImage() else { return nil }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        let options = [kCGImageDestinationLossyCompressionQuality: 0.46] as CFDictionary
        CGImageDestinationAddImage(dest, small, options)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return data as Data
    }
}

let capture = Capture()
var liveStream: SCStream?

func startCapture() async {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            fputs("no display\n", stderr)
            exit(1)
        }
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = SCStreamConfiguration()
        config.width = display.width
        config.height = display.height
        // The display runs at 240 Hz. Asking for 120 delivered about 114, so capture faster and emit 120.
        config.minimumFrameInterval = CMTime(value: 1, timescale: 240)
        config.queueDepth = 8
        config.showsCursor = true
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.capturesAudio = false
        let stream = SCStream(filter: filter, configuration: config, delegate: capture)
        liveStream = stream
        try stream.addStreamOutput(capture, type: .screen, sampleHandlerQueue: DispatchQueue(label: "cloud-tower-frames", qos: .userInteractive))
        try await stream.startCapture()
        capture.startClock()
        fputs("capture started \(display.width)x\(display.height), emitting 120 fps\n", stderr)
    } catch {
        fputs("capture failed: \(error)\n", stderr)
        exit(1)
    }
}

Task { await startCapture() }
RunLoop.main.run()
