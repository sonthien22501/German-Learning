import Foundation

public struct TickerWord: Codable, Equatable, Sendable {
    public let vocabId: String
    public let article: String
    public let lemma: String
    public let plural: String
    public let en: String
    public let vi: String
    public let stage: String
    public let exampleDe: String
    public let exampleEn: String
    public let exampleVi: String
    public let snoozedUntil: String?

    enum CodingKeys: String, CodingKey {
        case vocabId = "vocab_id"
        case article
        case lemma
        case plural
        case en
        case vi
        case stage
        case exampleDe = "example_de"
        case exampleEn = "example_en"
        case exampleVi = "example_vi"
        case snoozedUntil = "snoozed_until"
    }

    public init(
        vocabId: String,
        article: String,
        lemma: String,
        plural: String,
        en: String,
        vi: String,
        stage: String,
        exampleDe: String,
        exampleEn: String,
        exampleVi: String,
        snoozedUntil: String? = nil
    ) {
        self.vocabId = vocabId
        self.article = article
        self.lemma = lemma
        self.plural = plural
        self.en = en
        self.vi = vi
        self.stage = stage
        self.exampleDe = exampleDe
        self.exampleEn = exampleEn
        self.exampleVi = exampleVi
        self.snoozedUntil = snoozedUntil
    }

    public static func parseISO8601(_ raw: String?) -> Date? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: raw) {
            return date
        }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: raw)
    }

    public func snoozedUntilDate() -> Date? {
        Self.parseISO8601(snoozedUntil)
    }

    public var menuBarTitle: String {
        let trimmedArticle = article.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedArticle.isEmpty {
            return "\(lemma) · \(vi)"
        }
        return "[\(trimmedArticle)] \(lemma) · \(vi)"
    }

    public var hudText: String {
        "\(menuBarTitle) · \(en)"
    }

    public var spokenPhrase: String {
        let trimmedArticle = article.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedArticle.isEmpty {
            return lemma
        }
        return "\(trimmedArticle) \(lemma)"
    }

    public var menuSummaryTitle: String {
        let trimmedEn = en.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedEn.isEmpty {
            return menuBarTitle
        }
        return "\(menuBarTitle) — \(en)"
    }
}

public struct HealthStatus: Codable, Equatable, Sendable {
    public let status: String
    public let stages: Int
    public let geminiEnabled: Bool
    public let whisperEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case status
        case stages
        case geminiEnabled = "gemini_enabled"
        case whisperEnabled = "whisper_enabled"
    }
}

public enum BackendClientError: Error, LocalizedError, Sendable {
    case invalidStatusCode(Int)

    public var errorDescription: String? {
        switch self {
        case .invalidStatusCode(let code):
            return "Backend returned HTTP \(code)"
        }
    }
}

public final class BackendClient: Sendable {
    public let baseURL: URL
    private let session: URLSession

    public init(baseURL: URL = DaemonConfig.defaultBackendURL, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.session = session
    }

    public func fetchTicker() async throws -> TickerWord {
        try await fetchJSON(path: "api/daemon/ticker", as: TickerWord.self)
    }

    public func fetchHealth() async throws -> HealthStatus {
        try await fetchJSON(path: "api/health", as: HealthStatus.self)
    }

    private func fetchJSON<T: Decodable>(path: String, as type: T.Type) async throws -> T {
        let url = baseURL.appendingPathComponent(path)
        var request = URLRequest(url: url)
        request.timeoutInterval = 5
        let (data, response) = try await session.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw BackendClientError.invalidStatusCode(http.statusCode)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
