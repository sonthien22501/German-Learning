#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DAEMON_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${DAEMON_DIR}/.." && pwd)"
BACKEND_DIR="${REPO_ROOT}/backend"
FRONTEND_DIR="${REPO_ROOT}/frontend"

DRY_RUN=0
TARGET_DIR="${HOME}/Library/LaunchAgents"

if [[ "${1:-}" == "--dry-run" ]]; then
    DRY_RUN=1
    if [[ -n "${2:-}" ]]; then
        TARGET_DIR="$2"
    else
        echo "Usage: $0 [--dry-run <outdir>]" >&2
        exit 1
    fi
elif [[ -n "${1:-}" ]]; then
    echo "Usage: $0 [--dry-run <outdir>]" >&2
    exit 1
fi

UV_BIN="$(command -v uv || true)"
if [[ -z "${UV_BIN}" ]]; then
    if [[ -x "/opt/homebrew/bin/uv" ]]; then
        UV_BIN="/opt/homebrew/bin/uv"
    elif [[ -x "/usr/local/bin/uv" ]]; then
        UV_BIN="/usr/local/bin/uv"
    else
        echo "Error: 'uv' not found in PATH or standard Homebrew locations." >&2
        exit 1
    fi
fi

DAEMON_BIN="${DAEMON_DIR}/.build/release/DeutschCompanionDaemon"
ENGINE_LABEL="com.deutschcompanion.engine"
DAEMON_LABEL="com.deutschcompanion.daemon"
ENGINE_PLIST="${TARGET_DIR}/${ENGINE_LABEL}.plist"
DAEMON_PLIST="${TARGET_DIR}/${DAEMON_LABEL}.plist"

xml_escape() {
    local s="$1"
    s="${s//&/&amp;}"
    s="${s//</&lt;}"
    s="${s//>/&gt;}"
    s="${s//\"/&quot;}"
    printf '%s' "$s"
}

if [[ "${DRY_RUN}" -eq 0 ]]; then
    echo "Building frontend bundle..."
    (cd "${FRONTEND_DIR}" && npm run build)

    echo "Building Swift daemon (release)..."
    (cd "${DAEMON_DIR}" && swift build -c release)
fi

mkdir -p "${TARGET_DIR}"

ESC_UV_BIN="$(xml_escape "${UV_BIN}")"
ESC_BACKEND_DIR="$(xml_escape "${BACKEND_DIR}")"
ESC_DAEMON_BIN="$(xml_escape "${DAEMON_BIN}")"
ESC_DAEMON_DIR="$(xml_escape "${DAEMON_DIR}")"

EXTRA_ENV_ENTRIES=""
if [[ -n "${GEMINI_API_KEY:-}" ]]; then
    ESC_GEMINI_API_KEY="$(xml_escape "${GEMINI_API_KEY}")"
    EXTRA_ENV_ENTRIES+="        <key>GEMINI_API_KEY</key>"$'\n'
    EXTRA_ENV_ENTRIES+="        <string>${ESC_GEMINI_API_KEY}</string>"$'\n'
fi
if [[ -n "${GEMINI_MODEL:-}" ]]; then
    ESC_GEMINI_MODEL="$(xml_escape "${GEMINI_MODEL}")"
    EXTRA_ENV_ENTRIES+="        <key>GEMINI_MODEL</key>"$'\n'
    EXTRA_ENV_ENTRIES+="        <string>${ESC_GEMINI_MODEL}</string>"$'\n'
fi

cat > "${ENGINE_PLIST}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${ENGINE_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${ESC_UV_BIN}</string>
        <string>run</string>
        <string>uvicorn</string>
        <string>app.main:app</string>
        <string>--host</string>
        <string>127.0.0.1</string>
        <string>--port</string>
        <string>8765</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${ESC_BACKEND_DIR}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
${EXTRA_ENV_ENTRIES}    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/deutschcompanion-engine.out.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/deutschcompanion-engine.err.log</string>
</dict>
</plist>
EOF
chmod 600 "${ENGINE_PLIST}"

cat > "${DAEMON_PLIST}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${DAEMON_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${ESC_DAEMON_BIN}</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${ESC_DAEMON_DIR}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/deutschcompanion-daemon.out.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/deutschcompanion-daemon.err.log</string>
</dict>
</plist>
EOF

plutil -lint "${ENGINE_PLIST}"
plutil -lint "${DAEMON_PLIST}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
    echo "Dry-run complete. Generated plists in ${TARGET_DIR} (not loaded)."
    exit 0
fi

GUI_DOMAIN="gui/$(id -u)"
launchctl bootout "${GUI_DOMAIN}" "${ENGINE_PLIST}" 2>/dev/null || true
launchctl bootout "${GUI_DOMAIN}" "${DAEMON_PLIST}" 2>/dev/null || true

launchctl bootstrap "${GUI_DOMAIN}" "${ENGINE_PLIST}"
launchctl bootstrap "${GUI_DOMAIN}" "${DAEMON_PLIST}"

echo "Installed and started LaunchAgents:"
echo "  - ${ENGINE_PLIST}"
echo "  - ${DAEMON_PLIST}"
