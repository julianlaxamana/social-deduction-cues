#!/usr/bin/env bash
# Starts the game server and the frontend together. Ctrl+C stops both.
set -euo pipefail

cd "$(dirname "$0")"

for tool in uv npm; do
  if ! command -v "$tool" >/dev/null; then
    echo "run.sh: $tool is not installed. See README.md for what you need." >&2
    exit 1
  fi
done

if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "run.sh: something is already using port 8000, probably an old game server." >&2
  echo "Stop it first (lsof -nP -iTCP:8000 -sTCP:LISTEN shows what it is)." >&2
  exit 1
fi

if [ ! -d frontend/node_modules ]; then
  echo "Installing frontend packages..."
  (cd frontend && npm install)
fi

stop() {
  trap - INT TERM EXIT
  kill "${pids[@]}" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap 'stop; exit 0' INT TERM
trap stop EXIT

pids=()
(cd backend && exec uv run main.py) &
pids+=($!)
(cd frontend && exec npm run dev) &
pids+=($!)

echo "Game server on port 8000. Open the Local address Vite prints below"
echo "(usually http://localhost:5173)."
echo "Press Ctrl+C to stop both."

# If either one exits, stop the other too.
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null; do
  sleep 1
done
echo "run.sh: one of the servers stopped, so stopping the other." >&2
