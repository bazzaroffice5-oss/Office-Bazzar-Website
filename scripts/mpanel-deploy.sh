#!/bin/sh
set -eu

# MilesWeb mPanel safe deploy bridge:
# Handles both deploy layouts:
#   1) mPanel GitHub deploy running in ~/deploys/<...> while PersistentApp runs in ~/Office-Bazzar-Website
#   2) mPanel GitHub deploy running directly in ~/Office-Bazzar-Website
# Never overwrites or deletes .env, .env.local, runtime Zoho caches, or node_modules.

SRC_DIR="$(pwd)"
APP_DIR="${MPANEL_APP_DIR:-$HOME/Office-Bazzar-Website}"

echo "[mpanel-deploy] Source directory: $SRC_DIR"
echo "[mpanel-deploy] Target app directory: $APP_DIR"

if [ -d "$APP_DIR" ] && [ "$SRC_DIR" != "$APP_DIR" ]; then
  echo "[mpanel-deploy] Path mismatch detected (deploys/ -> Office-Bazzar-Website/). Syncing source safely..."
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete \
      --exclude='.git/' \
      --exclude='.next/' \
      --exclude='node_modules/' \
      --exclude='.env' \
      --exclude='.env.*' \
      --exclude='.zoho_token_cache.json' \
      --exclude='.zoho_lead_round_robin.json' \
      --exclude='.zoho_orders_downtime_outbox.json' \
      --exclude='src/lib/data/custom_products.json' \
      --exclude='src/lib/data/analytics_store.json' \
      --exclude='src/lib/data/blog_storage_state.json' \
      --exclude='backups/' \
      --exclude='*.zip' \
      --exclude='*.tar.gz' \
      --exclude='*.log' \
      "$SRC_DIR/" "$APP_DIR/"
  else
    # Fallback without rsync: preserve runtime journals & copy tracked source without touching .env* or node_modules
    PRESERVE_TMP="$(mktemp -d)"
    for keep_file in src/lib/data/custom_products.json src/lib/data/analytics_store.json src/lib/data/blog_storage_state.json; do
      if [ -f "$APP_DIR/$keep_file" ]; then
        mkdir -p "$PRESERVE_TMP/$(dirname "$keep_file")"
        cp -a "$APP_DIR/$keep_file" "$PRESERVE_TMP/$keep_file"
      fi
    done
    for item in src public content scripts supabase package.json package-lock.json next.config.ts tsconfig.json postcss.config.mjs eslint.config.mjs keystatic.config.ts AGENTS.md; do
      if [ -e "$SRC_DIR/$item" ]; then
        rm -rf "$APP_DIR/$item"
        cp -a "$SRC_DIR/$item" "$APP_DIR/$item"
      fi
    done
    for keep_file in src/lib/data/custom_products.json src/lib/data/analytics_store.json src/lib/data/blog_storage_state.json; do
      if [ -f "$PRESERVE_TMP/$keep_file" ]; then
        mkdir -p "$APP_DIR/$(dirname "$keep_file")"
        cp -a "$PRESERVE_TMP/$keep_file" "$APP_DIR/$keep_file"
      fi
    done
    rm -rf "$PRESERVE_TMP"
  fi
  # Prevent duplicate node_modules / .next bloat inside staging deploys/ directory
  rm -rf "$SRC_DIR/node_modules" "$SRC_DIR/.next" "$SRC_DIR"/*.tar.gz "$SRC_DIR"/*.zip 2>/dev/null || true
  cd "$APP_DIR"
else
  echo "[mpanel-deploy] Deploying directly inside $SRC_DIR"
fi

echo "[mpanel-deploy] Installing dependencies (preserving existing node_modules & .env*)..."
npm install --no-audit --no-fund --prefer-offline

echo "[mpanel-deploy] Building production .next bundle (max-old-space-size=896)..."
NODE_OPTIONS="--max-old-space-size=896" npm run build

if [ ! -f ".next/BUILD_ID" ] || [ ! -d ".next/server" ] || [ ! -d ".next/static" ]; then
  echo "[mpanel-deploy] ERROR: .next build output is incomplete!" >&2
  exit 1
fi

BUILD_ID="$(cat .next/BUILD_ID)"
echo "[mpanel-deploy] Build verified successfully. BUILD_ID=$BUILD_ID"

# Clean any leftover archive/temp files in app directory to keep disk usage minimal
rm -f next-build.tar.gz .next.zip server-src.zip 2>/dev/null || true

# Trigger graceful reload of PersistentApp (Automatic mode on Port 3000)
echo "[mpanel-deploy] Signalling Port 3000 Next.js process to reload..."
if command -v fuser >/dev/null 2>&1; then
  fuser -k 3000/tcp >/dev/null 2>&1 || true
elif command -v pkill >/dev/null 2>&1; then
  pkill -f "next-server" >/dev/null 2>&1 || true
  pkill -f "next start" >/dev/null 2>&1 || true
fi

echo "[mpanel-deploy] Done. PersistentApp (Automatic mode, Port 3000) will serve BUILD_ID=$BUILD_ID."
