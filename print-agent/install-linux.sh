#!/bin/bash
set -e

AGENT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_FILE="/etc/systemd/system/restrobomb-print-agent.service"

echo "Installing RestroBomb Print Agent as systemd service..."

if [ ! -f "$AGENT_DIR/.env" ]; then
  echo "Create $AGENT_DIR/.env from .env.example first."
  exit 1
fi

NODE_BIN="$(command -v node)"

sudo tee "$SERVICE_FILE" > /dev/null <<EOF
[Unit]
Description=RestroBomb Print Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$AGENT_DIR
ExecStart=$NODE_BIN $AGENT_DIR/index.js
Restart=always
RestartSec=10
EnvironmentFile=$AGENT_DIR/.env

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable restrobomb-print-agent
sudo systemctl start restrobomb-print-agent

echo "Done. Status:"
sudo systemctl status restrobomb-print-agent --no-pager
