#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${REPO_ROOT}/backend"
DAEMON_DIR="${REPO_ROOT}/macos-daemon"
URL="http://127.0.0.1:8765"

cleanup() {
    if [[ -n "${BACKEND_PID:-}" ]]; then
        kill "${BACKEND_PID}" 2>/dev/null || true
        wait "${BACKEND_PID}" 2>/dev/null || true
    fi
}
trap cleanup EXIT INT TERM

echo "Starting DeutschCompanion backend at ${URL}..."
(cd "${BACKEND_DIR}" && uv run uvicorn app.main:app --host 127.0.0.1 --port 8765) &
BACKEND_PID=$!

for _ in $(seq 1 30); do
    if curl -fsS "${URL}/api/health" >/dev/null 2>&1; then
        break
    fi
    sleep 0.5
done

if [[ -d "/Applications/Brave Browser.app" ]]; then
    open -a "Brave Browser" "${URL}" || true
else
    open "${URL}" || true
fi

echo "Building and starting macOS menu-bar daemon (Ctrl+C to stop)..."
cd "${DAEMON_DIR}"
swift run DeutschCompanionDaemon
