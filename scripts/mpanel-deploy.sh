#!/bin/sh
set -eu

# MilesWeb mPanel safe deploy bridge:
# Handles both deploy layouts:
#   1) mPanel GitHub deploy running in ~/deploys/<...> while PersistentApp runs in ~/Office-Bazzar-Website
#   2) mPanel GitHub deploy running directly in ~/Office-Bazzar-Website
# Never overwrites or deletes .env, .env.local, runtime Zoho caches, durable JSON journals, or node_modules.
# Set SKIP_SERVER_BUILD=1 when deploying prebuilt .next artifacts from GitHub Actions to avoid nproc/RAM spikes.

LOCK_DIR="/tmp/ob_mpanel_deploy.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  # Clear stale lock older than 20 minutes
  if [ -n "$(find "$LOCK_DIR" -maxdepth 0 -mmin +20 2>/dev/null || true)" ]; then
    echo "[mpanel-deploy] Removing stale lock directory $LOCK_DIR (>20m old)."
    rm -rf "$LOCK_DIR"
    mkdir "$LOCK_DIR"
  else
    echo "[mpanel-deploy] Another deployment is already running ($LOCK_DIR). Exiting safely to protect nproc limits."
    exit 0
  fi
fi
trap 'rm -rf "$LOCK_DIR"' EXIT

SRC_DIR="$(pwd)"
APP_DIR="${MPANEL_APP_DIR:-$HOME/Office-Bazzar-Website}"
SKIP_BUILD="${SKIP_SERVER_BUILD:-0}"

echo "[mpanel-deploy] Source directory: $SRC_DIR"
echo "[mpanel-deploy] Target app directory: $APP_DIR"
echo "[mpanel-deploy] SKIP_SERVER_BUILD=$SKIP_BUILD"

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

# Pre-build safe log/cache pruning (never touches .env*, node_modules, or src/lib/data/*.json)
echo "[mpanel-deploy] Running pre-build cache & log hygiene..."
rm -f next-build.tar.gz ob-release.tar.gz .next.zip server-src.zip 2>/dev/null || true
if [ -d ".next/cache" ]; then
  find ".next/cache" -type f -mtime +2 -delete 2>/dev/null || true
  rm -rf ".next/cache/images" 2>/dev/null || true
fi
rm -rf "$HOME/.npm/_cacache" "$HOME/.npm/_logs" 2>/dev/null || true
find "." -maxdepth 4 -type f -name '*.log' -size +50M -exec truncate -s 0 {} \; 2>/dev/null || true

if [ "$SKIP_BUILD" = "1" ]; then
  echo "[mpanel-deploy] SKIP_SERVER_BUILD=1 — skipping server-side npm install & next build."
else
  run_capped() {
    if command -v taskset >/dev/null 2>&1; then
      UV_THREADPOOL_SIZE=2 VIPS_CONCURRENCY=1 TOKIO_WORKER_THREADS=1 RAYON_NUM_THREADS=1 OMP_NUM_THREADS=1 taskset -c 0 "$@"
    else
      UV_THREADPOOL_SIZE=2 VIPS_CONCURRENCY=1 TOKIO_WORKER_THREADS=1 RAYON_NUM_THREADS=1 OMP_NUM_THREADS=1 "$@"
    fi
  }

  echo "[mpanel-deploy] Installing dependencies (preserving existing node_modules & .env*, thread-capped)..."
  run_capped npm install --no-audit --no-fund --prefer-offline

  echo "[mpanel-deploy] Building production .next bundle (max-old-space-size=896, thread-capped)..."
  NODE_OPTIONS="--max-old-space-size=896" run_capped npm run build
fi

if [ ! -f ".next/BUILD_ID" ] || [ ! -d ".next/server" ] || [ ! -d ".next/static" ]; then
  echo "[mpanel-deploy] ERROR: .next build output is incomplete — aborting before restart so running app stays online!" >&2
  exit 1
fi

BUILD_ID="$(cat .next/BUILD_ID)"
echo "[mpanel-deploy] Build verified successfully. BUILD_ID=$BUILD_ID"

# Clean any leftover archive/temp files, stale cache, and oversized logs (>50MB) safely
rm -f next-build.tar.gz ob-release.tar.gz .next.zip server-src.zip 2>/dev/null || true
if [ -d ".next/cache" ]; then
  find ".next/cache" -type f -mtime +2 -delete 2>/dev/null || true
  rm -rf ".next/cache/images" 2>/dev/null || true
fi
rm -rf "$HOME/.npm/_cacache" "$HOME/.npm/_logs" 2>/dev/null || true
find "." -maxdepth 4 -type f -name '*.log' -size +50M -exec truncate -s 0 {} \; 2>/dev/null || true

# Trigger graceful reload of PersistentApp (Automatic mode on Port 3000)
echo "[mpanel-deploy] Signalling Port 3000 Next.js process to reload..."
pkill -TERM -f '[n]ext-server' >/dev/null 2>&1 || true
if command -v fuser >/dev/null 2>&1; then
  fuser -k 3000/tcp >/dev/null 2>&1 || true
elif command -v pkill >/dev/null 2>&1; then
  pkill -f "next start" >/dev/null 2>&1 || true
fi

# Wait briefly; if next-server is not listening on 127.0.0.1:3000, start via $HOME/start-officebazzar.sh
sleep 2
IS_LISTENING=0
if command -v curl >/dev/null 2>&1 && curl -sS -o /dev/null -m 3 http://127.0.0.1:3000/api/health 2>/dev/null; then
  IS_LISTENING=1
elif pgrep -f '[n]ext-server' >/dev/null 2>&1; then
  IS_LISTENING=1
fi

if [ "$IS_LISTENING" = "0" ] && [ -f "$HOME/start-officebazzar.sh" ]; then
  echo "[mpanel-deploy] next-server not listening on 127.0.0.1:3000 — starting via $HOME/start-officebazzar.sh..."
  nohup sh "$HOME/start-officebazzar.sh" </dev/null >> "$HOME/next_live.log" 2>&1 &
fi

# Bounded synchronous post-deploy health check on http://127.0.0.1:3000/api/health (zero stray child processes)
if command -v curl >/dev/null 2>&1; then
  HEALTH_CODE="000"
  for attempt in 1 2 3 4 5; do
    sleep 3
    HEALTH_CODE="$(curl -sS -o /dev/null -w '%{http_code}' -m 10 http://127.0.0.1:3000/api/health 2>/dev/null || echo '000')"
    if [ "$HEALTH_CODE" = "200" ]; then
      echo "[mpanel-deploy] Post-deploy health check PASSED: http://127.0.0.1:3000/api/health -> HTTP 200"
      break
    fi
    echo "[mpanel-deploy] Post-deploy health check attempt ${attempt}/5 -> HTTP ${HEALTH_CODE}"
  done
  if [ "$HEALTH_CODE" != "200" ]; then
    echo "[mpanel-deploy] NOTICE: http://127.0.0.1:3000/api/health returned HTTP ${HEALTH_CODE} (PersistentApp may still be starting)."
  fi
fi

echo "[mpanel-deploy] Done. PersistentApp (Automatic mode, Port 3000) will serve BUILD_ID=$BUILD_ID."
