import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_SETTINGS, isValidLocalBackendUrl } from "../src/types";

describe("manifest.json", () => {
  const manifestPath = resolve(__dirname, "../manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));

  it("declares valid Manifest V3 configuration for YouTube, web pages, and Local Brain", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain("storage");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:8765/*");
    expect(manifest.background?.service_worker).toBe("background.js");
    expect(manifest.action?.default_popup).toBe("popup.html");
    expect(manifest.content_scripts?.[0]?.js).toContain("content.js");
    expect(manifest.content_scripts?.[0]?.matches).toContain("<all_urls>");
    expect(manifest.content_scripts?.[0]?.exclude_matches).toContain(
      "http://127.0.0.1:8765/*",
    );
    expect(manifest.content_scripts?.[0]?.exclude_matches).toContain(
      "http://localhost:8765/*",
    );
  });
});

describe("isValidLocalBackendUrl", () => {
  it("accepts localhost and 127.0.0.1 HTTP origins with optional port and trailing slash", () => {
    expect(isValidLocalBackendUrl("http://127.0.0.1:8765")).toBe(true);
    expect(isValidLocalBackendUrl("http://localhost:8765")).toBe(true);
    expect(isValidLocalBackendUrl("http://127.0.0.1:8765/")).toBe(true);
    expect(isValidLocalBackendUrl("http://localhost")).toBe(true);
  });

  it("rejects remote, disguised, non-HTTP, and LAN URLs", () => {
    expect(isValidLocalBackendUrl("https://evil.com")).toBe(false);
    expect(isValidLocalBackendUrl("http://127.0.0.1.evil.com:8765")).toBe(
      false,
    );
    expect(isValidLocalBackendUrl("javascript:alert(1)")).toBe(false);
    expect(isValidLocalBackendUrl("http://192.168.1.5:8765")).toBe(false);
    expect(isValidLocalBackendUrl("https://127.0.0.1:8765")).toBe(false);
    expect(isValidLocalBackendUrl("http://127.0.0.1:99999")).toBe(false);
    expect(isValidLocalBackendUrl("http://127.0.0.1:8765/api")).toBe(false);
    expect(isValidLocalBackendUrl("")).toBe(false);
  });

  it("exposes safe default settings pointing to Local Brain", () => {
    expect(DEFAULT_SETTINGS.backendUrl).toBe("http://127.0.0.1:8765");
    expect(DEFAULT_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_SETTINGS.showDE).toBe(true);
    expect(DEFAULT_SETTINGS.showVI).toBe(true);
    expect(DEFAULT_SETTINGS.showEN).toBe(true);
    expect(DEFAULT_SETTINGS.autoPauseOnLookup).toBe(true);
  });
});
