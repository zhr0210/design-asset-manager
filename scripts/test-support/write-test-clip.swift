// Writes the silent three-colour H.264 clip used by verify-motion-path when ffmpeg is not installed.
import AVFoundation

let output = URL(fileURLWithPath: CommandLine.arguments[1])
let colours: [(UInt8, UInt8, UInt8)] = [(0xd1, 0x41, 0x36), (0x27, 0xb5, 0xc0), (0xf7, 0xc0, 0x44)]
let width = 480, height = 270, rate: Int32 = 24
let writer = try AVAssetWriter(outputURL: output, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: [AVVideoAllowFrameReorderingKey: false, AVVideoMaxKeyFrameIntervalKey: 24],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
])
writer.add(input)
guard writer.startWriting() else { fatalError(String(describing: writer.error)) }
writer.startSession(atSourceTime: .zero)
for frame in 0..<(colours.count * Int(rate)) {
  while !input.isReadyForMoreMediaData { usleep(1000) }
  var buffer: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
  CVPixelBufferLockBaseAddress(buffer!, [])
  let bytes = CVPixelBufferGetBaseAddress(buffer!)!.assumingMemoryBound(to: UInt8.self)
  let stride = CVPixelBufferGetBytesPerRow(buffer!), (red, green, blue) = colours[frame / Int(rate)]
  for y in 0..<height { for x in 0..<width {
    let at = y * stride + x * 4
    bytes[at] = blue; bytes[at + 1] = green; bytes[at + 2] = red; bytes[at + 3] = 255
  } }
  CVPixelBufferUnlockBaseAddress(buffer!, [])
  adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: rate))
}
input.markAsFinished()
writer.endSession(atSourceTime: CMTime(value: CMTimeValue(colours.count * Int(rate)), timescale: rate))
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fatalError(String(describing: writer.error)) }
