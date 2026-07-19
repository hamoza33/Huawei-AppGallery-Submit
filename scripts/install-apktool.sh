#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS_DIR="${APKTOOL_DIR:-$ROOT_DIR/.tools/apktool}"
VERSION="${APKTOOL_VERSION:-3.0.2}"
JAR="$TOOLS_DIR/apktool.jar"
URL="https://github.com/iBotPeaches/Apktool/releases/download/v${VERSION}/apktool_${VERSION}.jar"

command -v java >/dev/null || {
  echo "Java is required. On Debian/Ubuntu: apt-get install -y default-jre-headless" >&2
  exit 1
}
mkdir -p "$TOOLS_DIR"
curl --fail --location --retry 3 "$URL" --output "$JAR.tmp"
mv "$JAR.tmp" "$JAR"
printf '%s\n' "$VERSION" > "$TOOLS_DIR/VERSION"
java -jar "$JAR" --version
echo "Apktool $VERSION installed at $JAR"
