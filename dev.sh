#!/bin/bash
# Start all RestroBomb services in dev mode
# Usage: ./dev.sh

trap 'kill 0; exit' SIGINT SIGTERM

DIR="$(cd "$(dirname "$0")" && pwd)"

echo "Starting RestroBomb dev environment..."
echo "  Server    → http://localhost:5000"
echo "  Dashboard → http://localhost:5173"
echo "  PWA       → http://localhost:5174"
echo "  Fleet     → http://localhost:5175"
echo "  Brain     → http://localhost:8080"
echo ""

cd "$DIR/server"                && npm run dev 2>&1 | sed 's/^/[server]  /' &
cd "$DIR/client"                && npm run dev 2>&1 | sed 's/^/[client]  /' &
cd "$DIR/customer-pwa"          && npm run dev 2>&1 | sed 's/^/[pwa]     /' &
cd "$DIR/fleet-pwa"             && npm run dev 2>&1 | sed 's/^/[fleet]   /' &
cd "$DIR/sling-agentic-module"  && python -m uvicorn src.app:app --host 127.0.0.1 --port 8080 --reload 2>&1 | sed 's/^/[brain]   /' &

wait
