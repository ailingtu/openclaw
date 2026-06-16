#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-/home/node}"
export OPENCLAW_HOME="${OPENCLAW_HOME:-/home/node}"
export OPENCLAW_STATE_DIR="${OPENCLAW_STATE_DIR:-/home/node/.openclaw}"
export OPENCLAW_CONFIG_DIR="${OPENCLAW_CONFIG_DIR:-$OPENCLAW_STATE_DIR}"
export OPENCLAW_CONFIG_PATH="${OPENCLAW_CONFIG_PATH:-$OPENCLAW_CONFIG_DIR/openclaw.json}"
export OPENCLAW_WORKSPACE_DIR="${OPENCLAW_WORKSPACE_DIR:-$OPENCLAW_STATE_DIR/workspace}"

INIT_MARKER="$OPENCLAW_STATE_DIR/.customer-image-initialized"
SEED_WORKSPACE="/opt/openclaw-lingtu/workspace"

mkdir -p "$OPENCLAW_STATE_DIR" "$OPENCLAW_CONFIG_DIR" "$OPENCLAW_WORKSPACE_DIR"

if [ ! -f "$INIT_MARKER" ]; then
  if [ -d "$SEED_WORKSPACE" ]; then
    for seed in "$SEED_WORKSPACE"/*; do
      [ -e "$seed" ] || continue
      target="$OPENCLAW_WORKSPACE_DIR/$(basename "$seed")"
      if [ ! -e "$target" ]; then
        cp -R "$seed" "$target"
      fi
    done
  fi

  node /app/dist/index.js config set --batch-json '[
    { "path": "gateway.mode", "value": "local" },
    { "path": "gateway.bind", "value": "lan" },
    { "path": "agents.defaults.workspace", "value": "/home/node/.openclaw/workspace" },
    { "path": "agents.defaults.model.primary", "value": "deepseek/deepseek-v4-flash" }
  ]'

  node /app/dist/index.js plugins disable openai 2>/dev/null || true
  node /app/dist/index.js models fallbacks add deepseek/deepseek-v4-pro 2>/dev/null || true

  if [ -n "${FEISHU_APP_ID:-}" ] && [ -n "${FEISHU_APP_SECRET:-}" ]; then
    printf '%s\n' "$FEISHU_APP_ID" "$FEISHU_APP_SECRET" | \
      node /app/dist/index.js channels add --channel feishu 2>/dev/null || true
  fi

  touch "$INIT_MARKER"
fi

if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
  echo "warning: DEEPSEEK_API_KEY is not set; DeepSeek is configured as the default model but calls will fail until the key is provided." >&2
fi

if [ -z "${LINGTU_API_KEY:-}" ]; then
  echo "warning: LINGTU_API_KEY is not set; Lingtu skills are installed but API calls will fail until the key is provided." >&2
fi

exec "$@"
