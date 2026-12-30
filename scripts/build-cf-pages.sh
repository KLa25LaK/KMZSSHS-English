#!/usr/bin/env bash
set -euo pipefail

OUT="cf-dist"
SUB="$OUT/KMZSSHS-English"
rm -rf "$OUT"
mkdir -p "$SUB"

for item in *; do
  case "$item" in
    cf-dist|scripts|google-apps-script|functions|._*) continue ;;
  esac
  cp -R "$item" "$SUB/"
done

# Remove any macOS AppleDouble files if copied
find "$OUT" -name '._*' -delete 2>/dev/null || true

[ -f icon.svg ] && cp icon.svg "$OUT/"
[ -f manifest.webmanifest ] && cp manifest.webmanifest "$OUT/"

cat > "$OUT/index.html" <<'EOF'
<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>基隆市立中山高中高中英文科學習網</title>
  <meta http-equiv="refresh" content="0;url=/KMZSSHS-English/" />
  <script>location.replace('/KMZSSHS-English/' + location.search + location.hash);</script>
</head>
<body style="background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;">
  正在前往 <a href="/KMZSSHS-English/" style="color:#7dd3fc;">基隆市立中山高中高中英文科學習網</a>…
</body>
</html>
EOF

echo "Cloudflare Pages build ready in $OUT/"
