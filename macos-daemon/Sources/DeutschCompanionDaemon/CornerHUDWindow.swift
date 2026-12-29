import AppKit
import DeutschCompanionCore

@MainActor
final class CornerHUDWindow: NSPanel {
    private let pillView = NSView()
    private let accentDot = NSView()
    private let label = NSTextField(labelWithString: "")

    init() {
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 260, height: 36),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        level = .floating
        ignoresMouseEvents = true
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        isMovableByWindowBackground = false
        hidesOnDeactivate = false

        setupViews()
        anchorBottomRight(size: NSSize(width: 260, height: 36))
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleScreenParametersChanged),
            name: NSApplication.didChangeScreenParametersNotification,
            object: nil
        )
    }

    @objc private func handleScreenParametersChanged() {
        anchorBottomRight(size: frame.size)
    }

    private func setupViews() {
        pillView.wantsLayer = true
        pillView.layer?.cornerRadius = 12
        pillView.layer?.backgroundColor = NSColor(calibratedRed: 0.08, green: 0.10, blue: 0.14, alpha: 0.86).cgColor
        pillView.layer?.borderWidth = 1.2
        pillView.layer?.borderColor = NSColor.white.withAlphaComponent(0.16).cgColor

        accentDot.wantsLayer = true
        accentDot.layer?.cornerRadius = 4
        accentDot.layer?.backgroundColor = NSColor.systemGray.cgColor

        label.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        label.textColor = NSColor.white.withAlphaComponent(0.96)
        label.lineBreakMode = .byTruncatingTail
        label.maximumNumberOfLines = 1

        accentDot.translatesAutoresizingMaskIntoConstraints = false
        label.translatesAutoresizingMaskIntoConstraints = false
        pillView.translatesAutoresizingMaskIntoConstraints = false

        pillView.addSubview(accentDot)
        pillView.addSubview(label)
        contentView = pillView

        NSLayoutConstraint.activate([
            accentDot.leadingAnchor.constraint(equalTo: pillView.leadingAnchor, constant: 12),
            accentDot.centerYAnchor.constraint(equalTo: pillView.centerYAnchor),
            accentDot.widthAnchor.constraint(equalToConstant: 8),
            accentDot.heightAnchor.constraint(equalToConstant: 8),

            label.leadingAnchor.constraint(equalTo: accentDot.trailingAnchor, constant: 8),
            label.trailingAnchor.constraint(equalTo: pillView.trailingAnchor, constant: -14),
            label.centerYAnchor.constraint(equalTo: pillView.centerYAnchor),
        ])
    }

    func update(word: TickerWord) {
        label.stringValue = word.hudText
        let accent = Self.color(forArticle: word.article)
        accentDot.layer?.backgroundColor = accent.cgColor
        pillView.layer?.borderColor = accent.withAlphaComponent(0.65).cgColor

        let textSize = label.intrinsicContentSize
        let width = min(max(textSize.width + 46, 160), 460)
        anchorBottomRight(size: NSSize(width: width, height: 36))
    }

    func setVisible(_ visible: Bool) {
        if visible {
            orderFrontRegardless()
        } else {
            orderOut(nil)
        }
    }

    private func anchorBottomRight(size: NSSize) {
        let visibleFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let padding: CGFloat = 18
        let origin = NSPoint(
            x: visibleFrame.maxX - size.width - padding,
            y: visibleFrame.minY + padding
        )
        setFrame(NSRect(origin: origin, size: size), display: true)
    }

    private static func color(forArticle article: String) -> NSColor {
        switch article.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "der":
            return NSColor(calibratedRed: 0.23, green: 0.51, blue: 0.96, alpha: 1.0)
        case "die":
            return NSColor(calibratedRed: 0.96, green: 0.25, blue: 0.37, alpha: 1.0)
        case "das":
            return NSColor(calibratedRed: 0.06, green: 0.73, blue: 0.51, alpha: 1.0)
        default:
            return NSColor(calibratedRed: 0.58, green: 0.64, blue: 0.72, alpha: 1.0)
        }
    }
}
