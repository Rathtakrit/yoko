import AVFoundation
import SwiftUI
import UIKit

/// Shows the engine's preview source aspect-filled and mirrored, the native twin of the web
/// app's `<video style="object-fit: cover; transform: scaleX(-1)">`.
struct StagePreviewView: UIViewRepresentable {
    let source: PreviewSource

    func makeUIView(context: Context) -> StagePreviewUIView {
        StagePreviewUIView()
    }

    func updateUIView(_ view: StagePreviewUIView, context: Context) {
        view.show(source)
    }

    static func dismantleUIView(_ view: StagePreviewUIView, coordinator: ()) {
        view.clear()
    }
}

final class StagePreviewUIView: UIView {
    private var captureLayer: AVCaptureVideoPreviewLayer?
    private var frameLayer: CALayer?
    private var frameSource: (any FrameImageSource)?
    private var displayLink: CADisplayLink?

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        isUserInteractionEnabled = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func show(_ source: PreviewSource) {
        switch source {
        case .capture(let session):
            guard captureLayer?.session !== session else { return }
            clear()
            let layer = AVCaptureVideoPreviewLayer(session: session)
            layer.videoGravity = .resizeAspectFill
            pinScannerView(layer.connection)
            self.layer.addSublayer(layer)
            captureLayer = layer

        case .frames(let source):
            guard frameSource !== source else { return }
            clear()
            let layer = CALayer()
            layer.contentsGravity = .resizeAspectFill
            layer.masksToBounds = true
            layer.transform = CATransform3DMakeScale(-1, 1, 1)
            self.layer.addSublayer(layer)
            frameLayer = layer
            frameSource = source
            let link = CADisplayLink(target: self, selector: #selector(showNewestFrame))
            link.add(to: .main, forMode: .common)
            displayLink = link
        }
        setNeedsLayout()
    }

    /// Pins the preview to the view the frame scanner assumes: portrait (90°) and mirrored.
    private func pinScannerView(_ connection: AVCaptureConnection?) {
        guard let connection else { return }
        if connection.isVideoRotationAngleSupported(90), connection.videoRotationAngle != 90 {
            connection.videoRotationAngle = 90
        }
        if connection.isVideoMirroringSupported, !connection.isVideoMirrored {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = true
        }
    }

    func clear() {
        displayLink?.invalidate()
        displayLink = nil
        captureLayer?.removeFromSuperlayer()
        captureLayer = nil
        frameLayer?.removeFromSuperlayer()
        frameLayer = nil
        frameSource = nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let captureLayer {
            captureLayer.frame = bounds
            pinScannerView(captureLayer.connection)
        }
        // A transformed layer is positioned with bounds and position, not frame.
        frameLayer?.bounds = CGRect(origin: .zero, size: bounds.size)
        frameLayer?.position = CGPoint(x: bounds.midX, y: bounds.midY)
        CATransaction.commit()
    }

    @objc private func showNewestFrame() {
        guard let image = frameSource?.latestImage() else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        frameLayer?.contents = image
        CATransaction.commit()
    }
}
