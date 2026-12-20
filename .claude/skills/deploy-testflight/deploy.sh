#!/usr/bin/env bash
# Build the Capacitor iOS app and upload it to App Store Connect / TestFlight.
# See SKILL.md (same dir) and docs/IOS.md. Usage:
#   deploy.sh [--no-upload] [--allow-dirty] [--skip-tests]
set -euo pipefail

TEAM_ID="756SJQAJF4"
UPLOAD=1 ALLOW_DIRTY=0 SKIP_TESTS=0
for arg in "$@"; do
  case "$arg" in
    --no-upload)   UPLOAD=0 ;;
    --allow-dirty) ALLOW_DIRTY=1 ;;
    --skip-tests)  SKIP_TESTS=1 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
APP_DIR="$REPO/listing-admin"
IOS_DIR="$APP_DIR/ios/App"
OUT_DIR="$IOS_DIR/build"   # gitignored
die() { echo "✗ $*" >&2; exit 1; }
step() { echo; echo "▸ $*"; }

# ── Signing credentials ────────────────────────────────────────────────────
# Default: the Apple ID signed in to Xcode (Settings → Accounts), the same one
# past Organizer uploads used. Optional: an App Store Connect API key (no Xcode
# session needed) — vars may live in ~/.appstoreconnect/card-garage.env.
[ -f "$HOME/.appstoreconnect/card-garage.env" ] && source "$HOME/.appstoreconnect/card-garage.env"
AUTH=(-allowProvisioningUpdates)
if [ -n "${ASC_KEY_ID:-}" ]; then
  : "${ASC_ISSUER_ID:?ASC_KEY_ID is set but ASC_ISSUER_ID is not — see SKILL.md}"
  ASC_KEY_PATH="${ASC_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8}"
  [ -f "$ASC_KEY_PATH" ] || die "API key not found at $ASC_KEY_PATH"
  AUTH+=(-authenticationKeyPath "$ASC_KEY_PATH"
         -authenticationKeyID "$ASC_KEY_ID"
         -authenticationKeyIssuerID "$ASC_ISSUER_ID")
fi

# ── Preflight ──────────────────────────────────────────────────────────────
step "Preflight"
if [ "$ALLOW_DIRTY" = 0 ] && [ -n "$(git -C "$REPO" status --porcelain)" ]; then
  die "working tree is dirty — commit first so the build is traceable (or --allow-dirty)"
fi
# Vite loads *.local files in production mode too; never ship a local-stack build.
for f in .env.local .env.production.local; do
  [ -e "$APP_DIR/$f" ] && die "listing-admin/$f exists — it would override the production env (docs/IOS.md)"
done
# Resolve VITE_SUPABASE_URL the way Vite does (exported > .env.production > .env)
# and require the hosted production project, never a local or other stack.
SUPA_URL="${VITE_SUPABASE_URL:-}"
for f in .env.production .env; do
  [ -n "$SUPA_URL" ] && break
  SUPA_URL="$(grep -s '^VITE_SUPABASE_URL=' "$APP_DIR/$f" | tail -1 | cut -d= -f2- | tr -d "\"'" || true)"
done
[ -n "$SUPA_URL" ] || die "VITE_SUPABASE_URL not set (listing-admin/.env or exported) — the app would show 'Set VITE_SUPABASE_URL…'"
[[ "$SUPA_URL" =~ ^https://[a-z0-9]+\.supabase\.co/?$ ]] || die "VITE_SUPABASE_URL=$SUPA_URL is not a hosted Supabase project — TestFlight builds must use production"
echo "  Supabase: $SUPA_URL"
SHA="$(git -C "$REPO" rev-parse --short HEAD)"
BRANCH="$(git -C "$REPO" rev-parse --abbrev-ref HEAD)"
MARKETING="$(grep -m1 'MARKETING_VERSION' "$IOS_DIR/App.xcodeproj/project.pbxproj" | sed -E 's/.*= ([^;]+);/\1/')"
BUILD="$(date -u +%Y%m%d%H%M)"   # monotonic, so no pbxproj bump/commit needed
echo "  version $MARKETING ($BUILD) from $BRANCH@$SHA"

# ── Web build + sync ───────────────────────────────────────────────────────
cd "$APP_DIR"
[ -d node_modules ] || { step "npm ci"; npm ci; }
if [ "$SKIP_TESTS" = 0 ]; then step "Vitest"; npm run test:run; fi
step "vite build && cap sync ios"
npm run ios:sync
if grep -rqsE '(127\.0\.0\.1|localhost):54321' dist; then
  die "dist/ references a local Supabase stack — fix the env and rerun"
fi

# ── Archive ────────────────────────────────────────────────────────────────
rm -rf "$OUT_DIR/App.xcarchive" "$OUT_DIR/export"
mkdir -p "$OUT_DIR"
step "xcodebuild archive"
xcodebuild archive -quiet \
  -project "$IOS_DIR/App.xcodeproj" -scheme App -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$OUT_DIR/App.xcarchive" \
  "${AUTH[@]}" \
  CURRENT_PROJECT_VERSION="$BUILD" DEVELOPMENT_TEAM="$TEAM_ID"

# ── Export / upload ────────────────────────────────────────────────────────
DEST=$([ "$UPLOAD" = 1 ] && echo upload || echo export)
cat > "$OUT_DIR/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DEST</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
step "xcodebuild -exportArchive ($DEST)"
xcodebuild -exportArchive \
  -archivePath "$OUT_DIR/App.xcarchive" \
  -exportOptionsPlist "$OUT_DIR/ExportOptions.plist" \
  -exportPath "$OUT_DIR/export" \
  "${AUTH[@]}"

echo
if [ "$UPLOAD" = 1 ]; then
  echo "✓ Uploaded Card Garage $MARKETING ($BUILD) from $BRANCH@$SHA."
  echo "  App Store Connect processing takes ~5–60 min; then it appears under TestFlight."
else
  echo "✓ Signed IPA (not uploaded): $OUT_DIR/export"
fi
