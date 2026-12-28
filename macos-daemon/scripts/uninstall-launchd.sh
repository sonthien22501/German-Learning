#!/usr/bin/env bash
set -euo pipefail

LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
GUI_DOMAIN="gui/$(id -u)"
ENGINE_PLIST="${LAUNCH_AGENTS_DIR}/com.deutschcompanion.engine.plist"
DAEMON_PLIST="${LAUNCH_AGENTS_DIR}/com.deutschcompanion.daemon.plist"

for plist in "${DAEMON_PLIST}" "${ENGINE_PLIST}"; do
    if [[ -f "${plist}" ]]; then
        launchctl bootout "${GUI_DOMAIN}" "${plist}" 2>/dev/null || true
        rm -f "${plist}"
        echo "Unloaded and removed ${plist}"
    else
        echo "Not installed: ${plist}"
    fi
done

echo "DeutschCompanion LaunchAgents uninstalled."
